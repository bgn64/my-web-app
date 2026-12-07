import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

type Database = Pick<Pool, "query">;

export interface MonthlyBudgetInput { readonly year: number; readonly month: number }
export interface MonthlyBudget extends MonthlyBudgetInput { readonly id: string }
export interface SpendingGroup {
  readonly id: string; readonly monthlyBudgetId: string; readonly name: string;
}
export interface BudgetItemInput { readonly name: string; readonly amount: string }
export type BudgetItemUpdate = Partial<BudgetItemInput>;
export interface BudgetItem extends BudgetItemInput {
  readonly id: string; readonly monthlyBudgetId: string; readonly spendingGroupId: string | null;
}
export interface BudgetItemDetail extends BudgetItem { readonly actualAmount: string }
export interface IncomeGroup {
  readonly monthlyBudgetId: string; readonly items: readonly BudgetItemDetail[];
}
export interface SpendingGroupDetail extends SpendingGroup { readonly items: readonly BudgetItemDetail[] }

const itemProjection = `i.id, i.monthly_budget_id AS "monthlyBudgetId",
  i.spending_group_id AS "spendingGroupId", i.name, i.amount::text AS amount`;

export async function listBudgets(pool: Pool, userId: string) {
  return (await pool.query<MonthlyBudget>(
    "SELECT id, year, month FROM monthly_budgets WHERE user_id = $1 ORDER BY year DESC, month DESC", [userId],
  )).rows;
}

export async function addBudget(pool: Database, userId: string, input: MonthlyBudgetInput) {
  const result = await pool.query<MonthlyBudget>(
    `INSERT INTO monthly_budgets (id, user_id, year, month) VALUES ($1, $2, $3, $4)
     ON CONFLICT ON CONSTRAINT monthly_budgets_user_period_unique DO NOTHING RETURNING id, year, month`,
    [randomUUID(), userId, input.year, input.month],
  );
  return result.rows[0] ?? null;
}

export async function removeBudget(pool: Pool, userId: string, id: string) {
  return (await pool.query("DELETE FROM monthly_budgets WHERE id = $1 AND user_id = $2", [id, userId])).rowCount === 1;
}

export async function listSpendingGroups(pool: Pool, userId: string, budgetId: string) {
  const result = await pool.query<{ id: string | null; monthlyBudgetId: string; name: string | null }>(
    `SELECT g.id, b.id AS "monthlyBudgetId", g.name FROM monthly_budgets b
     LEFT JOIN spending_groups g ON g.monthly_budget_id = b.id
     WHERE b.id = $1 AND b.user_id = $2 ORDER BY g.id`, [budgetId, userId],
  );
  if (!result.rows.length) return null;
  const groups: SpendingGroup[] = [];
  for (const row of result.rows) {
    if (row.id !== null && row.name !== null) groups.push({ id: row.id, monthlyBudgetId: row.monthlyBudgetId, name: row.name });
  }
  return groups;
}

export async function addSpendingGroup(pool: Database, userId: string, budgetId: string, name: string) {
  const result = await pool.query<SpendingGroup>(
    `WITH parent AS (
       SELECT id FROM monthly_budgets WHERE id = $2 AND user_id = $3 FOR KEY SHARE
     )
     INSERT INTO spending_groups (id, monthly_budget_id, name) SELECT $1, id, $4 FROM parent
     RETURNING id, monthly_budget_id AS "monthlyBudgetId", name`,
    [randomUUID(), budgetId, userId, name],
  );
  return result.rows[0] ?? null;
}

export async function removeSpendingGroup(pool: Pool, userId: string, id: string) {
  return (await pool.query(
    `DELETE FROM spending_groups g USING monthly_budgets b
     WHERE g.id = $1 AND g.monthly_budget_id = b.id AND b.user_id = $2`, [id, userId],
  )).rowCount === 1;
}

export async function renameSpendingGroup(pool: Pool, userId: string, id: string, name: string) {
  const result = await pool.query<SpendingGroup>(
    `UPDATE spending_groups g SET name = $3 FROM monthly_budgets b
     WHERE g.id = $1 AND g.monthly_budget_id = b.id AND b.user_id = $2
     RETURNING g.id, g.monthly_budget_id AS "monthlyBudgetId", g.name`,
    [id, userId, name],
  );
  return result.rows[0] ?? null;
}

export async function listSpendingItems(pool: Pool, userId: string, groupId: string) {
  const result = await pool.query<{
    id: string | null; monthlyBudgetId: string; spendingGroupId: string;
    name: string | null; amount: string | null;
  }>(
    `SELECT i.id, g.monthly_budget_id AS "monthlyBudgetId", g.id AS "spendingGroupId",
       i.name, i.amount::text AS amount
     FROM spending_groups g JOIN monthly_budgets b ON g.monthly_budget_id = b.id
     LEFT JOIN budget_items i ON i.spending_group_id = g.id
     WHERE g.id = $1 AND b.user_id = $2 ORDER BY i.id`, [groupId, userId],
  );
  if (!result.rows.length) return null;
  const items: BudgetItem[] = [];
  for (const row of result.rows) {
    if (row.id !== null && row.name !== null && row.amount !== null) {
      items.push({ id: row.id, monthlyBudgetId: row.monthlyBudgetId, spendingGroupId: row.spendingGroupId, name: row.name, amount: row.amount });
    }
  }
  return items;
}

export async function addSpendingItem(pool: Database, userId: string, groupId: string, input: BudgetItemInput) {
  // Lock budget before group, matching ancestor deletion order.
  const result = await pool.query<BudgetItem>(
    `WITH budget AS MATERIALIZED (
       SELECT b.id FROM monthly_budgets b JOIN spending_groups g ON g.monthly_budget_id = b.id
       WHERE g.id = $2 AND b.user_id = $3 FOR KEY SHARE OF b
     ), parent AS (
       SELECT g.id, g.monthly_budget_id FROM spending_groups g JOIN budget b ON g.monthly_budget_id = b.id
       WHERE g.id = $2 FOR KEY SHARE OF g
     )
     INSERT INTO budget_items AS i (id, monthly_budget_id, spending_group_id, name, amount)
     SELECT $1, monthly_budget_id, id, $4, $5 FROM parent RETURNING ${itemProjection}`,
    [randomUUID(), groupId, userId, input.name, input.amount],
  );
  return result.rows[0] ?? null;
}

export async function addIncomeItem(pool: Database, userId: string, budgetId: string, input: BudgetItemInput) {
  const result = await pool.query<BudgetItem>(
    `WITH parent AS (
       SELECT id FROM monthly_budgets WHERE id = $2 AND user_id = $3 FOR KEY SHARE
     )
     INSERT INTO budget_items AS i (id, monthly_budget_id, spending_group_id, name, amount)
     SELECT $1, id, NULL, $4, $5 FROM parent RETURNING ${itemProjection}`,
    [randomUUID(), budgetId, userId, input.name, input.amount],
  );
  return result.rows[0] ?? null;
}

export async function removeItem(pool: Pool, userId: string, id: string) {
  return (await pool.query(
    `DELETE FROM budget_items i USING monthly_budgets b
     WHERE i.id = $1 AND i.monthly_budget_id = b.id AND b.user_id = $2`, [id, userId],
  )).rowCount === 1;
}

export async function updateItem(pool: Pool, userId: string, id: string, input: BudgetItemUpdate) {
  const result = await pool.query<BudgetItem>(
    `UPDATE budget_items i SET amount = COALESCE($3, i.amount), name = COALESCE($4, i.name) FROM monthly_budgets b
     WHERE i.id = $1 AND i.monthly_budget_id = b.id AND b.user_id = $2 RETURNING ${itemProjection}`,
    [id, userId, input.amount, input.name],
  );
  return result.rows[0] ?? null;
}

export async function budgetDetail(pool: Database, userId: string, id: string) {
  const result = await pool.query<{
    id: string; year: number; month: number; groupId: string | null; groupName: string | null;
    itemId: string | null; itemName: string | null; amount: string | null; actualAmount: string;
  }>(
    `SELECT b.id, b.year, b.month, section.id AS "groupId", section.name AS "groupName",
       i.id AS "itemId", i.name AS "itemName", i.amount::text AS amount,
       COALESCE(SUM(CASE WHEN t.type = CASE WHEN i.spending_group_id IS NULL THEN 'credit' ELSE 'debit' END
         THEN t.amount ELSE -t.amount END), 0.00)::text AS "actualAmount"
     FROM monthly_budgets b
     CROSS JOIN LATERAL (
       SELECT NULL::uuid AS id, NULL::text AS name
       UNION ALL SELECT g.id, g.name FROM spending_groups g WHERE g.monthly_budget_id = b.id
     ) section
     LEFT JOIN budget_items i ON i.monthly_budget_id = b.id AND i.spending_group_id IS NOT DISTINCT FROM section.id
     LEFT JOIN transactions t ON t.budget_item_id = i.id AND t.user_id = b.user_id
     WHERE b.id = $1 AND b.user_id = $2
     GROUP BY b.id, section.id, section.name, i.id ORDER BY section.id, i.id`,
    [id, userId],
  );
  const first = result.rows[0];
  if (!first) return null;
  const incomeItems: BudgetItemDetail[] = [];
  const groups = new Map<string, SpendingGroup & { items: BudgetItemDetail[] }>();
  for (const row of result.rows) {
    let items = incomeItems;
    if (row.groupId !== null && row.groupName !== null) {
      let group = groups.get(row.groupId);
      if (!group) {
        group = { id: row.groupId, monthlyBudgetId: id, name: row.groupName, items: [] };
        groups.set(row.groupId, group);
      }
      items = group.items;
    }
    if (row.itemId !== null && row.itemName !== null && row.amount !== null) {
      items.push({ id: row.itemId, monthlyBudgetId: id, spendingGroupId: row.groupId, name: row.itemName, amount: row.amount, actualAmount: row.actualAmount });
    }
  }
  return {
    monthlyBudget: { id, year: first.year, month: first.month },
    incomeGroup: { monthlyBudgetId: id, items: incomeItems },
    spendingGroups: [...groups.values()],
  };
}

export async function copyBudget(pool: Pool, userId: string, input: MonthlyBudgetInput, sourceId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const source = await client.query<MonthlyBudget>(
      "SELECT id, year, month FROM monthly_budgets WHERE id = $1 AND user_id = $2 FOR SHARE", [sourceId, userId],
    );
    const budget = source.rows[0];
    let error: "missing" | "period" | undefined;
    if (!budget) error = "missing";
    else if (budget.year * 12 + budget.month !== input.year * 12 + input.month - 1) error = "period";
    if (error) { await client.query("ROLLBACK"); return { error }; }
    const detail = await budgetDetail(client, userId, sourceId);
    if (!detail) throw new Error("Locked copy source disappeared.");
    const monthlyBudget = await addBudget(client, userId, input);
    if (!monthlyBudget) { await client.query("ROLLBACK"); return { error: "conflict" as const }; }
    for (const item of detail.incomeGroup.items) {
      if (!await addIncomeItem(client, userId, monthlyBudget.id, item)) throw new Error("Copy income item could not be created.");
    }
    for (const group of detail.spendingGroups) {
      const created = await addSpendingGroup(client, userId, monthlyBudget.id, group.name);
      if (!created) throw new Error("Copy target group could not be created.");
      for (const item of group.items) {
        if (!await addSpendingItem(client, userId, created.id, item)) throw new Error("Copy target item could not be created.");
      }
    }
    await client.query("COMMIT");
    return { monthlyBudget };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
