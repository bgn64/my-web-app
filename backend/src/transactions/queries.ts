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
       JOIN budget_item_groups g ON i.group_id = g.id
       JOIN monthly_budgets b ON g.monthly_budget_id = b.id
       WHERE i.id = $3 AND b.user_id = $2 FOR KEY SHARE OF i
     )
     UPDATE transactions SET budget_item_id = $3
     WHERE id = $1 AND user_id = $2 AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM category))
     RETURNING ${projection}`,
    [id, userId, budgetItemId],
  );
  return result.rows[0] ?? null;
}
