import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

type Database = Pick<Pool, "query">;

export interface FinancialAccount {
  readonly id: string;
  readonly name: string;
  readonly source: "manual" | "plaid";
  readonly currency: "USD";
}

export const accountProjection = "id, name, source, currency";

export async function listAccounts(pool: Database, userId: string) {
  const result = await pool.query<FinancialAccount>(
    `SELECT ${accountProjection} FROM accounts WHERE user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
  return result.rows;
}

export async function addAccount(pool: Database, userId: string, name: string) {
  const result = await pool.query<FinancialAccount>(
    `INSERT INTO accounts (id, user_id, name, source)
     VALUES ($1, $2, $3, 'manual') RETURNING ${accountProjection}`,
    [randomUUID(), userId, name.trim()],
  );
  const account = result.rows[0];
  if (!account) throw new Error("Account insert did not return a row.");
  return account;
}

export async function removeAccount(pool: Database, userId: string, id: string) {
  const result = await pool.query(
    "DELETE FROM accounts WHERE id = $1 AND user_id = $2 AND source = 'manual'",
    [id, userId],
  );
  return result.rowCount === 1;
}

export async function accountExists(pool: Database, userId: string, id: string) {
  const result = await pool.query(
    "SELECT 1 FROM accounts WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  return (result.rowCount ?? 0) > 0;
}
