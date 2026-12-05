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
}

const projection = `id, to_char(date, 'YYYY-MM-DD') AS date, description, type, amount::text AS amount`;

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

export async function removeTransaction(pool: Pool, userId: string, id: string) {
  const result = await pool.query(
    "DELETE FROM transactions WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  return result.rowCount === 1;
}
