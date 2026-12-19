import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { decryptToken, encryptToken } from "../src/plaid/crypto.js";
import { convertAmount, normalizeTransaction } from "../src/plaid/normalize.js";
import { PlaidGatewayError, type PlaidGateway, type PlaidSyncPage } from "../src/plaid/client.js";
import { createFakePlaid, setupResourceTests } from "./resources.js";

function fakeGateway(overrides: Partial<PlaidGateway> = {}): PlaidGateway {
  const base = createFakePlaid();
  return { ...base, ...overrides };
}

function transaction(id: string, accountId: string, amount: number, overrides: Record<string, unknown> = {}) {
  return {
    transactionId: id, accountId, date: "2026-12-05", name: `Merchant ${id}`, merchantName: null,
    amount, pending: false, ...overrides,
  };
}

test("Plaid link, exchange, account ownership, and sync lifecycle", async (t) => {
  const queue: PlaidSyncPage[] = [];
  const gateway = fakeGateway({
    async syncTransactions(_accessToken, cursor) {
      return queue.shift() ?? { added: [], modified: [], removed: [], accounts: [], nextCursor: cursor ?? "cursor-1", hasMore: false };
    },
  });
  const { request, accounts, pool } = await setupResourceTests(t, gateway);
  const [first, second] = accounts;

  const link = await request({ method: "POST", url: "/api/plaid/link-token" });
  assert.equal(link.statusCode, 200, link.body);
  assert.equal(link.json<{ linkToken: string }>().linkToken, `link-sandbox-${first.id}`);

  queue.push({
    added: [
      transaction("txn-debit", "plaid-account-1", 12.5),
      transaction("txn-credit", "plaid-account-1", -25, { merchantName: "Payroll" }),
      transaction("txn-pending", "plaid-account-1", 1, { pending: true }),
    ],
    modified: [], removed: [], accounts: [{ accountId: "plaid-account-1", name: "Checking", currency: "USD" }],
    nextCursor: "cursor-1", hasMore: false,
  });
  const exchanged = await request({ method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "public-1" } });
  assert.equal(exchanged.statusCode, 201, exchanged.body);
  const body = exchanged.json<{ connection: { id: string; institutionName: string; accounts: { id: string; name: string }[] }; accounts: { id: string }[]; sync: { inserted: number; skipped: number }; warning: string | null }>();
  assert.equal(body.connection.institutionName, "Test Bank");
  assert.equal(body.connection.accounts.length, 1);
  assert.equal(body.connection.accounts[0].name, "Checking");
  assert.equal(body.sync.inserted, 2);
  assert.equal(body.sync.skipped, 0);
  assert.equal(body.warning, null);
  assert.ok(!exchanged.body.includes("access-"));

  const listed = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { description: string; source: string; accountId: string; type: string; amount: string }[] }>().transactions;
  const plaidRows = listed.filter((row) => row.source === "plaid");
  assert.equal(plaidRows.length, 2);
  assert.ok(plaidRows.some((row) => row.description === "Merchant txn-debit" && row.type === "debit" && row.amount === "12.50" && row.accountId === body.accounts[0].id));
  assert.ok(plaidRows.some((row) => row.description === "Payroll" && row.type === "credit" && row.amount === "25.00"));

  const raw = await pool.query<{ access_token_encrypted: Buffer; transactions_cursor: string }>(
    "SELECT access_token_encrypted, transactions_cursor FROM plaid_items WHERE id = $1", [body.connection.id],
  );
  assert.equal(raw.rows[0].transactions_cursor, "cursor-1");
  assert.notEqual(raw.rows[0].access_token_encrypted.toString("utf8"), "access-public-1");

  const duplicate = await request({ method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "public-1" } });
  assert.equal(duplicate.statusCode, 409, duplicate.body);

  const connections = (await request({ method: "GET", url: "/api/plaid/connections" })).json<{ connections: { id: string }[] }>().connections;
  assert.equal(connections.length, 1);
  assert.equal((await request({ method: "GET", url: `/api/plaid/connections/${body.connection.id}` }, second.cookie)).statusCode, 404);

  // Incremental sync: update one transaction (keeping its category), remove another, add a new one.
  const category = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2026, month: 12 } });
  const budgetId = category.json<{ monthlyBudget: { id: string } }>().monthlyBudget.id;
  const item = await request({ method: "POST", url: `/api/monthly-budgets/${budgetId}/income-group/items`, payload: { name: "Coffee", amount: "0.00" } });
  const itemId = item.json<{ item: { id: string } }>().item.id;
  const target = plaidRows.find((row) => row.description === "Merchant txn-debit");
  assert.ok(target);
  const allTransactions = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { id: string; description: string }[] }>().transactions;
  const targetId = allTransactions.find((row) => row.description === "Merchant txn-debit")!.id;
  assert.equal((await request({ method: "PATCH", url: `/api/transactions/${targetId}`, payload: { budgetItemId: itemId } })).statusCode, 200);

  queue.push({
    added: [transaction("txn-new", "plaid-account-1", 3)],
    modified: [transaction("txn-debit", "plaid-account-1", 14.5, { name: "Coffee Shop Updated" })],
    removed: [{ transactionId: "txn-credit", accountId: "plaid-account-1" }],
    accounts: [{ accountId: "plaid-account-1", name: "Checking", currency: "USD" }],
    nextCursor: "cursor-2", hasMore: false,
  });
  const synced = await request({ method: "POST", url: `/api/plaid/connections/${body.connection.id}/sync` });
  assert.equal(synced.statusCode, 200, synced.body);
  assert.deepEqual(synced.json<{ sync: unknown }>().sync, { inserted: 1, updated: 1, removed: 1, skipped: 0, warnings: [] });

  const after = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { id: string; description: string; budgetItemId: string | null; source: string }[] }>().transactions;
  assert.ok(!after.some((row) => row.description === "Payroll"));
  assert.ok(after.some((row) => row.id === targetId && row.description === "Coffee Shop Updated" && row.budgetItemId === itemId && row.source === "plaid"));
  assert.ok(after.some((row) => row.description === "Merchant txn-new"));

  const replayed = await request({ method: "POST", url: `/api/plaid/connections/${body.connection.id}/sync` });
  assert.equal(replayed.statusCode, 200, replayed.body);
  assert.deepEqual(replayed.json<{ sync: unknown }>().sync, { inserted: 0, updated: 0, removed: 0, skipped: 0, warnings: [] });

  assert.equal((await request({ method: "POST", url: `/api/plaid/connections/${body.connection.id}/sync` }, second.cookie)).statusCode, 404);

  // Deleting the connection removes its Plaid accounts and transactions but not manual accounts.
  assert.equal((await request({ method: "DELETE", url: `/api/plaid/connections/${body.connection.id}` }, second.cookie)).statusCode, 404);
  const removed = await request({ method: "DELETE", url: `/api/plaid/connections/${body.connection.id}` });
  assert.equal(removed.statusCode, 204, removed.body);
  const remaining = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { source: string }[] }>().transactions;
  assert.equal(remaining.filter((row) => row.source === "plaid").length, 0);
  const accountList = (await request({ method: "GET", url: "/api/accounts" })).json<{ accounts: { id: string }[] }>().accounts;
  assert.ok(!accountList.some((account) => account.id === body.accounts[0].id));
  assert.ok(accountList.some((account) => account.id === first.accountId));
});

test("Plaid sync failures roll back the page, retain the cursor, and surface sanitized errors", async (t) => {
  let fail = false;
  const gateway = fakeGateway({
    async syncTransactions(_accessToken, cursor) {
      if (fail) throw new PlaidGatewayError("This bank connection needs to be reconnected.", 400, "ITEM_LOGIN_REQUIRED");
      return {
        added: cursor ? [transaction("txn-2", "plaid-account-1", 5)] : [transaction("txn-1", "plaid-account-1", 5)],
        modified: [], removed: [],
        accounts: [{ accountId: "plaid-account-1", name: "Checking", currency: "USD" }],
        nextCursor: cursor ? "cursor-2" : "cursor-1", hasMore: false,
      };
    },
  });
  const { request, pool } = await setupResourceTests(t, gateway);
  const exchanged = await request({ method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "public-2" } });
  assert.equal(exchanged.statusCode, 201, exchanged.body);
  const connectionId = exchanged.json<{ connection: { id: string } }>().connection.id;

  fail = true;
  const failed = await request({ method: "POST", url: `/api/plaid/connections/${connectionId}/sync` });
  assert.equal(failed.statusCode, 502, failed.body);
  assert.deepEqual(failed.json(), { error: "This bank connection needs to be reconnected." });
  assert.ok(!failed.body.includes("access-"));

  const stored = await pool.query<{ transactions_cursor: string; last_error: string }>(
    "SELECT transactions_cursor, last_error FROM plaid_items WHERE id = $1", [connectionId],
  );
  assert.equal(stored.rows[0].transactions_cursor, "cursor-1");
  assert.equal(stored.rows[0].last_error, "This bank connection needs to be reconnected.");

  fail = false;
  const retried = await request({ method: "POST", url: `/api/plaid/connections/${connectionId}/sync` });
  assert.equal(retried.statusCode, 200, retried.body);
  const cleared = await pool.query<{ transactions_cursor: string; last_error: string | null }>(
    "SELECT transactions_cursor, last_error FROM plaid_items WHERE id = $1", [connectionId],
  );
  assert.equal(cleared.rows[0].transactions_cursor, "cursor-2");
  assert.equal(cleared.rows[0].last_error, null);
  const rows = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { description: string }[] }>().transactions;
  assert.deepEqual(rows.map((row) => row.description).sort(), ["Merchant txn-1", "Merchant txn-2"]);
});

test("Plaid sync skips unsupported currencies and pending rows with warnings", async (t) => {
  const gateway = fakeGateway({
    async syncTransactions(_accessToken, cursor) {
      return {
        added: [
          transaction("txn-usd", "plaid-account-1", 5),
          transaction("txn-eur", "plaid-account-2", 7),
          transaction("txn-pending", "plaid-account-1", 1, { pending: true }),
        ],
        modified: [], removed: [],
        accounts: [
          { accountId: "plaid-account-1", name: "Checking", currency: "USD" },
          { accountId: "plaid-account-2", name: "Euro", currency: "EUR" },
        ],
        nextCursor: cursor ? cursor : "cursor-1", hasMore: false,
      };
    },
  });
  const { request } = await setupResourceTests(t, gateway);
  const exchanged = await request({ method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "public-3" } });
  assert.equal(exchanged.statusCode, 201, exchanged.body);
  const body = exchanged.json<{ sync: { inserted: number; warnings: string[] }; accounts: { name: string }[] }>();
  assert.equal(body.sync.inserted, 1);
  assert.ok(body.sync.warnings.some((warning) => warning.includes("unsupported currency")));
  assert.ok(!body.accounts.some((account) => account.name === "Euro"));
});

test("manual accounts API enforces validation, ownership, and cascade deletion", async (t) => {
  const { request, accounts } = await setupResourceTests(t);
  const [first, second] = accounts;
  const created = await request({ method: "POST", url: "/api/accounts", payload: { name: " Savings " } });
  assert.equal(created.statusCode, 201, created.body);
  const account = created.json<{ account: { id: string; name: string; source: string; currency: string } }>().account;
  assert.deepEqual(account, { id: account.id, name: "Savings", source: "manual", currency: "USD" });

  const listed = (await request({ method: "GET", url: "/api/accounts" })).json<{ accounts: { id: string }[] }>().accounts;
  assert.ok(listed.some((entry) => entry.id === account.id));
  assert.ok(!(await request({ method: "GET", url: "/api/accounts" }, second.cookie)).json<{ accounts: { id: string }[] }>().accounts.some((entry) => entry.id === account.id));

  for (const payload of [{}, { name: "" }, { name: "   " }, { name: 1 }, { name: "Valid", source: "plaid" }]) {
    assert.equal((await request({ method: "POST", url: "/api/accounts", payload })).statusCode, 400);
  }
  assert.equal((await request({ method: "DELETE", url: `/api/accounts/${account.id}` }, second.cookie)).statusCode, 404);

  const transaction = await request({ method: "POST", url: "/api/transactions", payload: {
    accountId: account.id, date: "2026-12-05", description: "Savings deposit", type: "credit", amount: "10.00",
  } });
  assert.equal(transaction.statusCode, 201, transaction.body);
  const imported = await request({ method: "POST", url: "/api/transactions/imports", payload: {
    accountId: account.id, fileName: "savings.csv", skippedCount: 0,
    transactions: [{ date: "2026-12-05", description: "Savings deposit", type: "credit", amount: "10.00" }],
  } });
  assert.equal(imported.statusCode, 201, imported.body);
  assert.equal(imported.json<{ transactions: unknown[] }>().transactions.length, 1);

  // CSV fingerprints are scoped to the destination account.
  const sameCsvOtherAccount = await request({ method: "POST", url: "/api/transactions/imports", payload: {
    accountId: first.accountId, fileName: "savings.csv", skippedCount: 0,
    transactions: [{ date: "2026-12-05", description: "Savings deposit", type: "credit", amount: "10.00" }],
  } });
  assert.equal(sameCsvOtherAccount.statusCode, 201, sameCsvOtherAccount.body);
  assert.equal(sameCsvOtherAccount.json<{ transactions: unknown[] }>().transactions.length, 1);

  const removed = await request({ method: "DELETE", url: `/api/accounts/${account.id}` });
  assert.equal(removed.statusCode, 204, removed.body);
  const remaining = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { accountId: string }[] }>().transactions;
  assert.ok(!remaining.some((row) => row.accountId === account.id));

  const foreignAccount = await request({ method: "POST", url: "/api/transactions", payload: {
    accountId: first.accountId, date: "2026-12-05", description: "Cross-user", type: "credit", amount: "1.00",
  } }, second.cookie);
  assert.equal(foreignAccount.statusCode, 404, foreignAccount.body);
  assert.equal((await request({ method: "GET", url: `/api/transactions?accountId=${first.accountId}` }, second.cookie)).statusCode, 404);
  const filtered = await request({ method: "GET", url: `/api/transactions?accountId=${first.accountId}` });
  assert.equal(filtered.statusCode, 200, filtered.body);
  assert.ok(filtered.json<{ transactions: { accountId: string }[] }>().transactions.every((row) => row.accountId === first.accountId));
});

test("Plaid routes require authentication and reject cross-site writes", async (t) => {
  const gateway = fakeGateway();
  const { request, origin } = await setupResourceTests(t, gateway);
  for (const options of [
    { method: "POST", url: "/api/plaid/link-token" },
    { method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "x" } },
    { method: "GET", url: "/api/plaid/connections" },
    { method: "GET", url: `/api/plaid/connections/${randomUUID()}` },
    { method: "POST", url: `/api/plaid/connections/${randomUUID()}/sync` },
    { method: "DELETE", url: `/api/plaid/connections/${randomUUID()}` },
    { method: "GET", url: "/api/accounts" },
    { method: "POST", url: "/api/accounts", payload: { name: "x" } },
    { method: "DELETE", url: `/api/accounts/${randomUUID()}` },
  ]) {
    assert.equal((await request(options, "")).statusCode, 401, options.url);
  }
  for (const options of [
    { method: "POST", url: "/api/plaid/link-token" },
    { method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "x" } },
    { method: "POST", url: "/api/accounts", payload: { name: "x" } },
    { method: "DELETE", url: `/api/accounts/${randomUUID()}` },
  ]) {
    const response = await request({ ...options, headers: { origin: "https://foreign.example" } });
    assert.equal(response.statusCode, 403, options.url);
  }
  assert.equal((await request({ method: "GET", url: "/api/plaid/connections", headers: { origin } })).statusCode, 200);
});
test("Plaid sync handles multi-page cursors and rolls back a failed later page", async (t) => {
  const queue: PlaidSyncPage[] = [];
  const gateway = fakeGateway({
    async syncTransactions(_accessToken, cursor) {
      const next = queue.shift();
      if (!next) throw new PlaidGatewayError("Plaid could not complete the request.", 500, "INTERNAL_SERVER_ERROR");
      assert.ok(cursor === null || typeof cursor === "string");
      return next;
    },
  });
  const { request, pool } = await setupResourceTests(t, gateway);
  queue.push({
    added: [transaction("txn-page-1", "plaid-account-1", 10)],
    modified: [], removed: [],
    accounts: [{ accountId: "plaid-account-1", name: "Checking", currency: "USD" }],
    nextCursor: "cursor-page-1", hasMore: true,
  });
  queue.push({
    added: [transaction("txn-page-2", "plaid-account-1", 20)],
    modified: [], removed: [], accounts: [],
    nextCursor: "cursor-page-2", hasMore: false,
  });
  const exchanged = await request({ method: "POST", url: "/api/plaid/exchange", payload: { publicToken: "public-pages" } });
  assert.equal(exchanged.statusCode, 201, exchanged.body);
  const connectionId = exchanged.json<{ connection: { id: string } }>().connection.id;
  const rows = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { description: string }[] }>().transactions;
  assert.deepEqual(rows.map((row) => row.description).sort(), ["Merchant txn-page-1", "Merchant txn-page-2"]);
  const stored = await pool.query<{ transactions_cursor: string }>("SELECT transactions_cursor FROM plaid_items WHERE id = $1", [connectionId]);
  assert.equal(stored.rows[0].transactions_cursor, "cursor-page-2");

  // First page succeeds, second page fails: the first page is committed and its cursor retained.
  queue.push({
    added: [transaction("txn-page-3", "plaid-account-1", 30)],
    modified: [], removed: [], accounts: [],
    nextCursor: "cursor-page-3", hasMore: true,
  });
  const failed = await request({ method: "POST", url: `/api/plaid/connections/${connectionId}/sync` });
  assert.equal(failed.statusCode, 502, failed.body);
  assert.deepEqual(failed.json(), { error: "Plaid could not complete the request." });
  const afterFailure = await pool.query<{ transactions_cursor: string; last_error: string }>(
    "SELECT transactions_cursor, last_error FROM plaid_items WHERE id = $1", [connectionId],
  );
  assert.equal(afterFailure.rows[0].transactions_cursor, "cursor-page-3");
  assert.equal(afterFailure.rows[0].last_error, "Plaid could not complete the request.");
  const afterRows = (await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: { description: string }[] }>().transactions;
  assert.deepEqual(afterRows.map((row) => row.description).sort(), ["Merchant txn-page-1", "Merchant txn-page-2", "Merchant txn-page-3"]);

  queue.push({ added: [], modified: [], removed: [], accounts: [], nextCursor: "cursor-page-4", hasMore: false });
  const retried = await request({ method: "POST", url: `/api/plaid/connections/${connectionId}/sync` });
  assert.equal(retried.statusCode, 200, retried.body);
  const final = await pool.query<{ transactions_cursor: string; last_error: string | null }>(
    "SELECT transactions_cursor, last_error FROM plaid_items WHERE id = $1", [connectionId],
  );
  assert.equal(final.rows[0].transactions_cursor, "cursor-page-4");
  assert.equal(final.rows[0].last_error, null);
});
