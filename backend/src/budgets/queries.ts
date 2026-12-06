import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export interface MonthlyBudgetInput {
  readonly year: number;
  readonly month: number;
}
export interface MonthlyBudget extends MonthlyBudgetInput {
  readonly id: string;
}
export interface BudgetGroup {
  readonly id: string;
  readonly monthlyBudgetId: string;
  readonly name: string;
}
export interface BudgetItemInput {
  readonly name: string;
  readonly type: "credit" | "debit";
  readonly amount: string;
}
export interface BudgetItem extends BudgetItemInput {
  readonly id: string;
  readonly groupId: string;
}

export async function listBudgets(pool: Pool, userId: string) {
  return (await pool.query<MonthlyBudget>(
    "SELECT id, year, month FROM monthly_budgets WHERE user_id = $1 ORDER BY year DESC, month DESC",
    [userId],
  )).rows;
}

export async function addBudget(pool: Pool, userId: string, input: MonthlyBudgetInput) {
  const result = await pool.query<MonthlyBudget>(
    `INSERT INTO monthly_budgets (id, user_id, year, month) VALUES ($1, $2, $3, $4)
     ON CONFLICT ON CONSTRAINT monthly_budgets_user_period_unique DO NOTHING
     RETURNING id, year, month`,
    [randomUUID(), userId, input.year, input.month],
  );
  return result.rows[0] ?? null;
}

export async function removeBudget(pool: Pool, userId: string, id: string) {
  return (await pool.query("DELETE FROM monthly_budgets WHERE id = $1 AND user_id = $2", [id, userId])).rowCount === 1;
}

export async function listGroups(pool: Pool, userId: string, budgetId: string) {
  const result = await pool.query<{
    id: string | null; monthlyBudgetId: string; name: string | null;
  }>(
    `SELECT g.id, b.id AS "monthlyBudgetId", g.name FROM monthly_budgets b
     LEFT JOIN budget_item_groups g ON g.monthly_budget_id = b.id
     WHERE b.id = $1 AND b.user_id = $2 ORDER BY g.id`,
    [budgetId, userId],
  );
  if (!result.rows.length) return null;
  const groups: BudgetGroup[] = [];
  for (const row of result.rows) {
    if (row.id !== null && row.name !== null) {
      groups.push({ id: row.id, monthlyBudgetId: row.monthlyBudgetId, name: row.name });
    }
  }
  return groups;
}

export async function addGroup(pool: Pool, userId: string, budgetId: string, name: string) {
  const result = await pool.query<BudgetGroup>(
    `WITH parent AS (
       SELECT id FROM monthly_budgets WHERE id = $2 AND user_id = $3 FOR KEY SHARE
     )
     INSERT INTO budget_item_groups (id, monthly_budget_id, name)
     SELECT $1, id, $4 FROM parent
     RETURNING id, monthly_budget_id AS "monthlyBudgetId", name`,
    [randomUUID(), budgetId, userId, name],
  );
  return result.rows[0] ?? null;
}

export async function removeGroup(pool: Pool, userId: string, id: string) {
  return (await pool.query(
    `DELETE FROM budget_item_groups g USING monthly_budgets b
     WHERE g.id = $1 AND g.monthly_budget_id = b.id AND b.user_id = $2`,
    [id, userId],
  )).rowCount === 1;
}

export async function listItems(pool: Pool, userId: string, groupId: string) {
  const result = await pool.query<{
    id: string | null; groupId: string; name: string | null;
    type: "credit" | "debit" | null; amount: string | null;
  }>(
    `SELECT i.id, g.id AS "groupId", i.name, i.type, i.amount::text AS amount
     FROM budget_item_groups g JOIN monthly_budgets b ON g.monthly_budget_id = b.id
     LEFT JOIN budget_items i ON i.group_id = g.id
     WHERE g.id = $1 AND b.user_id = $2 ORDER BY i.id`,
    [groupId, userId],
  );
  if (!result.rows.length) return null;
  const items: BudgetItem[] = [];
  for (const row of result.rows) {
    if (row.id !== null && row.name !== null && row.type !== null && row.amount !== null) {
      items.push({ id: row.id, groupId: row.groupId, name: row.name, type: row.type, amount: row.amount });
    }
  }
  return items;
}

export async function addItem(pool: Pool, userId: string, groupId: string, input: BudgetItemInput) {
  // Match cascade deletion's ancestor-first lock order to avoid deadlocks.
  const result = await pool.query<BudgetItem>(
    `WITH budget AS MATERIALIZED (
       SELECT b.id FROM monthly_budgets b
       JOIN budget_item_groups g ON g.monthly_budget_id = b.id
       WHERE g.id = $2 AND b.user_id = $3 FOR KEY SHARE OF b
     ), parent AS (
       SELECT g.id FROM budget_item_groups g
       JOIN budget b ON g.monthly_budget_id = b.id
       WHERE g.id = $2 FOR KEY SHARE OF g
     )
     INSERT INTO budget_items (id, group_id, name, type, amount)
     SELECT $1, id, $4, $5, $6 FROM parent
     RETURNING id, group_id AS "groupId", name, type, amount::text AS amount`,
    [randomUUID(), groupId, userId, input.name, input.type, input.amount],
  );
  return result.rows[0] ?? null;
}

export async function removeItem(pool: Pool, userId: string, id: string) {
  return (await pool.query(
    `DELETE FROM budget_items i USING budget_item_groups g, monthly_budgets b
     WHERE i.id = $1 AND i.group_id = g.id AND g.monthly_budget_id = b.id AND b.user_id = $2`,
    [id, userId],
  )).rowCount === 1;
}
