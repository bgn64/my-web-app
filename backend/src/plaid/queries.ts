import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { accountProjection, type FinancialAccount } from "../accounts/queries.js";
import type { PlaidAccountData, PlaidGateway, PlaidSyncPage } from "./client.js";
import { decryptToken, encryptToken } from "./crypto.js";
import { normalizeTransaction } from "./normalize.js";

export interface PlaidConnection {
  readonly id: string;
  readonly institutionId: string | null;
  readonly institutionName: string | null;
  readonly lastSyncedAt: string | null;
  readonly nextDueAt: string;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly accounts: readonly FinancialAccount[];
}

export interface SyncSummary {
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
  readonly skipped: number;
  readonly warnings: readonly string[];
}

const connectionProjection = `id, institution_id AS "institutionId", institution_name AS "institutionName",
  to_char(last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "lastSyncedAt",
  to_char(next_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "nextDueAt",
  last_error AS "lastError",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"`;

export class PlaidSyncConflictError extends Error {
  constructor() {
    super("A Plaid sync is already running for this connection.");
    this.name = "PlaidSyncConflictError";
  }
}

export class PlaidConnectionChangedError extends Error {
  constructor() {
    super("Plaid connection changed during sync. Please retry.");
    this.name = "PlaidConnectionChangedError";
  }
}

async function attachAccounts(pool: Pick<Pool, "query">, userId: string, rows: readonly Omit<PlaidConnection, "accounts">[]) {
  if (!rows.length) return [];
  const accounts = await pool.query<FinancialAccount & { plaidItemId: string }>(
    `SELECT id, name, source, currency, plaid_item_id AS "plaidItemId"
     FROM accounts WHERE user_id = $1 AND plaid_item_id = ANY($2::uuid[]) ORDER BY created_at, id`,
    [userId, rows.map((row) => row.id)],
  );
  const byItem = new Map<string, FinancialAccount[]>();
  for (const account of accounts.rows) {
    const list = byItem.get(account.plaidItemId) ?? [];
    list.push({ id: account.id, name: account.name, source: account.source, currency: account.currency });
    byItem.set(account.plaidItemId, list);
  }
  return rows.map((row) => ({ ...row, accounts: byItem.get(row.id) ?? [] }));
}

export async function listConnections(pool: Pool, userId: string) {
  const result = await pool.query<Omit<PlaidConnection, "accounts">>(
    `SELECT ${connectionProjection} FROM plaid_items WHERE user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
  return attachAccounts(pool, userId, result.rows);
}

export async function getConnection(pool: Pool, userId: string, id: string) {
  const result = await pool.query<Omit<PlaidConnection, "accounts">>(
    `SELECT ${connectionProjection} FROM plaid_items WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  return (await attachAccounts(pool, userId, result.rows))[0] ?? null;
}

export async function exchangeAndStore(
  pool: Pool,
  userId: string,
  publicToken: string,
  gateway: PlaidGateway,
  encryptionKey: Buffer,
) {
  const exchanged = await gateway.exchangePublicToken(publicToken);
  const encrypted = encryptToken(encryptionKey, exchanged.accessToken);
  const client = await pool.connect();
  let connectionId: string | undefined;
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO plaid_items (id, user_id, plaid_item_id, institution_id, institution_name, access_token_encrypted)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, plaid_item_id) DO NOTHING RETURNING id`,
      [randomUUID(), userId, exchanged.itemId, exchanged.institutionId, exchanged.institutionName, encrypted],
    );
    connectionId = inserted.rows[0]?.id;
    if (!connectionId) {
      await client.query("ROLLBACK");
      return { duplicate: true as const };
    }
    for (const account of exchanged.accounts) {
      if (account.currency !== "USD") continue;
      await upsertAccount(client, userId, connectionId, account);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  let sync: SyncSummary | null = null;
  let warning: string | undefined;
  try {
    sync = await syncConnection(pool, userId, connectionId, gateway, encryptionKey);
  } catch (error) {
    if (error instanceof Error && error.name === "PlaidGatewayError") warning = error.message;
    else throw error;
  }
  const connection = await getConnection(pool, userId, connectionId);
  if (!connection) throw new Error("Plaid connection disappeared after exchange.");
  return { duplicate: false as const, connection, sync, warning };
}

async function upsertAccount(
  client: PoolClient,
  userId: string,
  plaidItemId: string,
  account: PlaidAccountData,
) {
  const name = account.name.trim().slice(0, 200) || "Account";
  const result = await client.query<FinancialAccount>(
    `INSERT INTO accounts (id, user_id, name, source, plaid_item_id, plaid_account_id)
     VALUES ($1, $2, $3, 'plaid', $4, $5)
     ON CONFLICT (plaid_item_id, plaid_account_id) WHERE source = 'plaid'
       DO UPDATE SET name = EXCLUDED.name
     RETURNING ${accountProjection}`,
    [randomUUID(), userId, name, plaidItemId, account.accountId],
  );
  const stored = result.rows[0];
  if (!stored) throw new Error("Plaid account upsert did not return a row.");
  return stored;
}

async function accountIdFor(client: PoolClient, plaidItemId: string, plaidAccountId: string) {
  const result = await client.query<{ id: string }>(
    "SELECT id FROM accounts WHERE plaid_item_id = $1 AND plaid_account_id = $2",
    [plaidItemId, plaidAccountId],
  );
  return result.rows[0]?.id ?? null;
}

async function applyPage(
  client: PoolClient,
  userId: string,
  connectionId: string,
  plaidItemId: string,
  page: PlaidSyncPage,
  summary: { inserted: number; updated: number; removed: number; skipped: number; warnings: string[] },
) {
  for (const account of page.accounts) {
    if (account.currency !== "USD") {
      if (!summary.warnings.includes(`Account "${account.name}" uses an unsupported currency; only USD accounts are synced.`)) {
        summary.warnings.push(`Account "${account.name}" uses an unsupported currency; only USD accounts are synced.`);
      }
      continue;
    }
    await upsertAccount(client, userId, connectionId, account);
  }
  const accountCache = new Map<string, string | null>();
  const resolveAccount = async (plaidAccountId: string) => {
    if (!accountCache.has(plaidAccountId)) {
      accountCache.set(plaidAccountId, await accountIdFor(client, connectionId, plaidAccountId));
    }
    return accountCache.get(plaidAccountId) ?? null;
  };

  for (const transaction of [...page.added, ...page.modified]) {
    const normalized = normalizeTransaction(transaction);
    if (!normalized.ok) {
      if (normalized.reason !== "pending") summary.skipped++;
      continue;
    }
    const accountId = await resolveAccount(transaction.accountId);
    if (!accountId) {
      summary.skipped++;
      continue;
    }
    const value = normalized.value;
    const inserted = await client.query(
      `INSERT INTO transactions (id, user_id, account_id, date, description, type, amount, source, external_transaction_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'plaid', $8)
       ON CONFLICT (account_id, source, external_transaction_id) WHERE external_transaction_id IS NOT NULL
       DO UPDATE SET date = EXCLUDED.date, description = EXCLUDED.description,
         type = EXCLUDED.type, amount = EXCLUDED.amount
       WHERE (transactions.date, transactions.description, transactions.type, transactions.amount)
         IS DISTINCT FROM (EXCLUDED.date, EXCLUDED.description, EXCLUDED.type, EXCLUDED.amount)
       RETURNING (xmax = 0) AS inserted`,
      [randomUUID(), userId, accountId, value.date, value.description, value.type, value.amount, transaction.transactionId],
    );
    if (inserted.rowCount) {
      if (inserted.rows[0]?.inserted) summary.inserted++;
      else summary.updated++;
    }
  }

  for (const removed of page.removed) {
    const accountId = await resolveAccount(removed.accountId);
    if (!accountId) continue;
    const result = await client.query(
      "DELETE FROM transactions WHERE account_id = $1 AND source = 'plaid' AND external_transaction_id = $2",
      [accountId, removed.transactionId],
    );
    summary.removed += result.rowCount ?? 0;
  }
}

export async function syncConnection(
  pool: Pool,
  userId: string,
  connectionId: string,
  gateway: PlaidGateway,
  encryptionKey: Buffer,
): Promise<SyncSummary | null> {
  const client = await pool.connect();
  let locked = false;
  let discard = false;
  const summary = { inserted: 0, updated: 0, removed: 0, skipped: 0, warnings: [] as string[] };
  try {
    const lock = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended('plaid-sync:' || $1, 0)) AS locked",
      [connectionId],
    );
    if (!lock.rows[0]?.locked) throw new PlaidSyncConflictError();
    locked = true;
    const result = await client.query<{
      id: string; plaid_item_id: string; access_token_encrypted: Buffer; transactions_cursor: string | null;
    }>(
      "SELECT id, plaid_item_id, access_token_encrypted, transactions_cursor FROM plaid_items WHERE id = $1 AND user_id = $2",
      [connectionId, userId],
    );
    const connection = result.rows[0];
    if (!connection) return null;
    const accessToken = decryptToken(encryptionKey, connection.access_token_encrypted);
    let cursor = connection.transactions_cursor;
    try {
      let hasMore = true;
      while (hasMore) {
        const page = await gateway.syncTransactions(accessToken, cursor);
        await client.query("BEGIN");
        try {
          const current = await client.query(
            "SELECT id FROM plaid_items WHERE id = $1 AND user_id = $2 FOR UPDATE",
            [connectionId, userId],
          );
          if (!current.rowCount) throw new PlaidConnectionChangedError();
          await applyPage(client, userId, connectionId, connection.plaid_item_id, page, summary);
          await client.query(
            "UPDATE plaid_items SET transactions_cursor = $2 WHERE id = $1",
            [connectionId, page.nextCursor],
          );
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
        cursor = page.nextCursor;
        hasMore = page.hasMore;
      }
      await client.query(
        "UPDATE plaid_items SET last_synced_at = now(), last_error = NULL, next_due_at = now() + interval '24 hours' WHERE id = $1",
        [connectionId],
      );
      return summary;
    } catch (error) {
      const message = error instanceof Error && error.name === "PlaidGatewayError" ? error.message : "Plaid sync failed.";
      await client.query(
        "UPDATE plaid_items SET last_error = $2, next_due_at = now() + interval '1 hour' WHERE id = $1",
        [connectionId, message],
      ).catch(() => undefined);
      throw error;
    }
  } finally {
    try {
      if (locked) {
        const unlocked = await client.query<{ unlocked: boolean }>(
          "SELECT pg_advisory_unlock(hashtextextended('plaid-sync:' || $1, 0)) AS unlocked",
          [connectionId],
        );
        if (!unlocked.rows[0]?.unlocked) discard = true;
      }
    } catch {
      discard = true;
    }
    client.release(discard);
  }
}

export async function removeConnection(
  pool: Pool,
  userId: string,
  id: string,
  gateway: PlaidGateway,
  encryptionKey: Buffer,
) {
  const result = await pool.query<{ access_token_encrypted: Buffer }>(
    "SELECT access_token_encrypted FROM plaid_items WHERE id = $1 AND user_id = $2",
    [id, userId],
  );
  const row = result.rows[0];
  if (!row) return false;
  const accessToken = decryptToken(encryptionKey, row.access_token_encrypted);
  try {
    await gateway.removeItem(accessToken);
  } catch {
    // Plaid may reject Items that were already removed; local cleanup still proceeds.
  }
  const removed = await pool.query("DELETE FROM plaid_items WHERE id = $1 AND user_id = $2", [id, userId]);
  return removed.rowCount === 1;
}

export async function listDueConnections(pool: Pool, limit = 10) {
  const result = await pool.query<{ id: string; user_id: string }>(
    "SELECT id, user_id FROM plaid_items WHERE next_due_at <= now() ORDER BY next_due_at LIMIT $1",
    [limit],
  );
  return result.rows;
}



