import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { Transaction, TransactionInput } from "./queries.js";

const FINGERPRINT_VERSION = "csv-import-v1";

export interface CsvImportSummary {
  readonly id: string;
  readonly accountId: string;
  readonly fileName: string;
  readonly importedAt: string;
  readonly totalCount: number;
  readonly newCount: number;
  readonly duplicateCount: number;
  readonly skippedCount: number;
  readonly earliestDate: string;
  readonly latestDate: string;
}

export interface CsvImportInput {
  readonly accountId: string;
  readonly fileName: string;
  readonly skippedCount: number;
  readonly transactions: readonly Omit<TransactionInput, "accountId">[];
}

export interface CsvImportResult {
  readonly import: CsvImportSummary;
  readonly transactions: readonly Transaction[];
}

export interface CsvImportPosition {
  readonly importedAt: string;
  readonly id: string;
}

const importProjection = `id, account_id AS "accountId", file_name AS "fileName",
  to_char(imported_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "importedAt",
  total_count AS "totalCount", new_count AS "newCount", duplicate_count AS "duplicateCount",
  skipped_count AS "skippedCount", to_char(earliest_date, 'YYYY-MM-DD') AS "earliestDate",
  to_char(latest_date, 'YYYY-MM-DD') AS "latestDate"`;

function normalizeDescription(description: string) {
  return description.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function fingerprint(userId: string, accountId: string, input: Omit<TransactionInput, "accountId">, occurrence: number) {
  const canonical = JSON.stringify([
    FINGERPRINT_VERSION,
    userId,
    accountId,
    input.date,
    input.type,
    input.amount,
    normalizeDescription(input.description),
    occurrence,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

export async function importCsvTransactions(pool: Pool, userId: string, input: CsvImportInput): Promise<CsvImportResult | null> {
  const occurrences = new Map<string, number>();
  const candidates = input.transactions.map((transaction) => {
    const base = JSON.stringify([
      FINGERPRINT_VERSION,
      userId,
      input.accountId,
      transaction.date,
      transaction.type,
      transaction.amount,
      normalizeDescription(transaction.description),
    ]);
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    return {
      id: randomUUID(),
      transaction,
      fingerprint: fingerprint(userId, input.accountId, transaction, occurrence),
    };
  });
  const dates = input.transactions.map((transaction) => transaction.date);
  const earliestDate = dates.reduce((earliest, date) => date < earliest ? date : earliest);
  const latestDate = dates.reduce((latest, date) => date > latest ? date : latest);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const account = await client.query(
      "SELECT id FROM accounts WHERE id = $1 AND user_id = $2 FOR KEY SHARE",
      [input.accountId, userId],
    );
    if (!account.rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    const values: string[] = [];
    const parameters: unknown[] = [];
    for (const candidate of candidates) {
      const offset = parameters.length;
      values.push(`(${Array.from({ length: 8 }, (_, index) => `$${offset + index + 1}`).join(", ")}, 'csv')`);
      parameters.push(
        candidate.id, userId, input.accountId, candidate.transaction.date, candidate.transaction.description,
        candidate.transaction.type, candidate.transaction.amount, candidate.fingerprint,
      );
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO transactions (id, user_id, account_id, date, description, type, amount, external_transaction_id, source)
       VALUES ${values.join(", ")}
       ON CONFLICT (account_id, source, external_transaction_id) WHERE external_transaction_id IS NOT NULL DO NOTHING
       RETURNING id`,
      parameters,
    );
    const insertedIds = new Set(inserted.rows.map((row) => row.id));
    const transactions: Transaction[] = candidates
      .filter((candidate) => insertedIds.has(candidate.id))
      .map((candidate) => ({
        id: candidate.id,
        ...candidate.transaction,
        accountId: input.accountId,
        source: "csv",
        budgetItemId: null,
      }));
    const totalCount = candidates.length;
    const newCount = transactions.length;
    const duplicateCount = totalCount - newCount;
    const history = await client.query<CsvImportSummary>(
      `INSERT INTO csv_imports
         (id, user_id, account_id, file_name, total_count, new_count, duplicate_count, skipped_count, earliest_date, latest_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${importProjection}`,
      [
        randomUUID(), userId, input.accountId, input.fileName, totalCount, newCount, duplicateCount,
        input.skippedCount, earliestDate, latestDate,
      ],
    );
    const summary = history.rows[0];
    if (!summary) throw new Error("CSV import insert did not return a row.");
    await client.query("COMMIT");
    return { import: summary, transactions };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listCsvImports(
  pool: Pool, userId: string, limit: number, position?: CsvImportPosition,
) {
  const result = await pool.query<CsvImportSummary>(
    `SELECT ${importProjection} FROM csv_imports
     WHERE user_id = $1
       AND ($2::timestamptz IS NULL OR (imported_at, id) < ($2::timestamptz, $3::uuid))
     ORDER BY imported_at DESC, id DESC LIMIT $4`,
    [userId, position?.importedAt ?? null, position?.id ?? null, limit + 1],
  );
  const imports = result.rows.slice(0, limit);
  const last = imports[imports.length - 1];
  const nextCursor = result.rows.length > limit && last
    ? Buffer.from(`${last.importedAt}|${last.id}`).toString("base64url") : null;
  return { imports, nextCursor };
}


