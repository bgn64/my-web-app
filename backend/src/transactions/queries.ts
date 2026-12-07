import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export interface TransactionInput {
  readonly date: string;
  readonly description: string;
  readonly type: "credit" | "debit";
  readonly amount: string;
}

export interface Transaction extends TransactionInput {
  readonly id: string;
  readonly budgetItemId: string | null;
}

const projection = `id, to_char(date, 'YYYY-MM-DD') AS date, description, type, amount::text AS amount,
  budget_item_id AS "budgetItemId"`;

export async function listTransactions(pool: Pool, userId: string) {
  const result = await pool.query<Transaction>(
    `SELECT ${projection} FROM transactions WHERE user_id = $1 ORDER BY transactions.date DESC, id ASC`,
    [userId],
  );
  return result.rows;
}

export interface TransactionPosition { date: string; id: string }

export interface MonthlyTransaction extends Transaction { readonly budgetItemName: string | null }

export async function monthlyTransactionPage(
  pool: Pool, userId: string, budgetId: string, limit: number, status: "categorized" | "uncategorized",
  search: string, position?: TransactionPosition,
) {
  const budget = await pool.query<{ year: number; month: number }>(
    "SELECT year, month FROM monthly_budgets WHERE id = $1 AND user_id = $2", [budgetId, userId],
  );
  const period = budget.rows[0];
  if (!period) return null;
  const result = await pool.query<MonthlyTransaction>(
    `SELECT t.id, to_char(t.date, 'YYYY-MM-DD') AS date, t.description, t.type, t.amount::text AS amount,
       t.budget_item_id AS "budgetItemId", i.name AS "budgetItemName"
     FROM transactions t LEFT JOIN budget_items i ON i.id = t.budget_item_id
     LEFT JOIN monthly_budgets b ON b.id = i.monthly_budget_id AND b.user_id = t.user_id
     WHERE t.user_id = $1 AND t.date >= make_date($2, $3, 1)
       AND t.date < make_date($2, $3, 1) + interval '1 month'
       AND (CASE WHEN $4 = 'categorized' THEN t.budget_item_id IS NOT NULL ELSE t.budget_item_id IS NULL END)
       AND strpos(lower(t.description), lower($5)) > 0
       AND ($6::date IS NULL OR t.date < $6 OR (t.date = $6 AND t.id > $7::uuid))
       AND (i.id IS NULL OR b.id IS NOT NULL)
     ORDER BY t.date DESC, t.id ASC LIMIT $8`,
    [userId, period.year, period.month, status, search, position?.date ?? null, position?.id ?? null, limit + 1],
  );
  const transactions = result.rows.slice(0, limit);
  const last = transactions[transactions.length - 1];
  const nextCursor = result.rows.length > limit && last
    ? Buffer.from(`${last.date}|${last.id}`).toString("base64url") : null;
  return { transactions, nextCursor };
}

export async function transactionPage(
  pool: Pool, userId: string, limit: number, position?: TransactionPosition, budgetId?: string,
) {
  if (budgetId && !(await pool.query(
    "SELECT id FROM monthly_budgets WHERE id = $1 AND user_id = $2", [budgetId, userId],
  )).rowCount) return null;
  const result = await pool.query<Transaction>(
    `SELECT ${projection} FROM transactions
     WHERE user_id = $1
       AND ($2::date IS NULL OR date < $2 OR (date = $2 AND id > $3::uuid))
       AND ($4::uuid IS NULL OR budget_item_id IN (
         SELECT i.id FROM budget_items i JOIN monthly_budgets b ON i.monthly_budget_id = b.id
         WHERE b.id = $4 AND b.user_id = $1
       ))
     ORDER BY transactions.date DESC, id ASC LIMIT $5`,
    [userId, position?.date ?? null, position?.id ?? null, budgetId ?? null, limit + 1],
  );
  const transactions = result.rows.slice(0, limit);
  const last = transactions[transactions.length - 1];
  const nextCursor = result.rows.length > limit && last
    ? Buffer.from(`${last.date}|${last.id}`).toString("base64url") : null;
  return { transactions, nextCursor };
}

export async function addTransaction(pool: Pool, userId: string, input: TransactionInput) {
  const result = await pool.query<Transaction>(
    `INSERT INTO transactions (id, user_id, date, description, type, amount)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${projection}`,
    [randomUUID(), userId, input.date, input.description, input.type, input.amount],
  );
  const transaction = result.rows[0];
  if (!transaction) {
    throw new Error("Transaction insert did not return a row.");
  }
  return transaction;
}

export async function addTransactions(pool: Pool, userId: string, inputs: readonly TransactionInput[]) {
  const ids = inputs.map(() => randomUUID());
  const values: string[] = [];
  const parameters: string[] = [];
  for (const [index, input] of inputs.entries()) {
    const offset = parameters.length;
    values.push(`(${[1, 2, 3, 4, 5, 6].map((n) => `$${offset + n}`).join(", ")})`);
    parameters.push(ids[index], userId, input.date, input.description, input.type, input.amount);
  }
  const result = await pool.query<Transaction>(
    `INSERT INTO transactions (id, user_id, date, description, type, amount)
     VALUES ${values.join(", ")} RETURNING ${projection}`,
    parameters,
  );
  const byId = new Map(result.rows.map((transaction) => [transaction.id, transaction]));
  return ids.map((id) => {
    const transaction = byId.get(id);
    if (!transaction) throw new Error("Transaction batch insert did not return every row.");
    return transaction;
  });
}

export async function removeTransaction(pool: Pool, userId: string, id: string) {
  const result = await pool.query(
    "DELETE FROM transactions WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  return result.rowCount === 1;
}

export async function categorizeTransaction(pool: Pool, userId: string, id: string, budgetItemId: string | null) {
  const result = await pool.query<Transaction>(
    `WITH category AS MATERIALIZED (
       SELECT i.id FROM budget_items i
       JOIN monthly_budgets b ON i.monthly_budget_id = b.id
       WHERE i.id = $3 AND b.user_id = $2 FOR KEY SHARE OF i
     )
     UPDATE transactions SET budget_item_id = $3
     WHERE id = $1 AND user_id = $2 AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM category))
     RETURNING ${projection}`,
    [id, userId, budgetItemId],
  );
  return result.rows[0] ?? null;
}
