import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { registerAuthRoutes } from "../src/auth-routes.js";
import { migrateApp } from "../src/app-migrations.js";
import { registerTransactionRoutes } from "../src/transactions/routes.js";
import type { Transaction } from "../src/transactions/queries.js";
import { createTestPool } from "./database.js";

test("user-owned budget transactions", async (t) => {
  const pool = createTestPool();
  const app = buildApp();
  app.log.level = "silent";
  const origin = "http://localhost:3000";
  const auth = createAuth(pool, { publicOrigin: origin, secret: randomBytes(32).toString("hex") });
  registerAuthRoutes(app, auth);
  registerTransactionRoutes(app, pool, auth, origin);
  const prefix = `budget_${randomBytes(6).toString("hex")}`;
  const emails = [`${prefix}@example.com`, `${prefix}_other@example.com`];
  t.after(async () => {
    try {
      await app.close();
      await pool.query('DELETE FROM "user" WHERE email = ANY($1::text[])', [emails]);
    } finally {
      await pool.end();
    }
  });
  const request = (cookie: string, options: InjectOptions) => app.inject({
    ...options,
    headers: { origin, cookie, ...options.headers },
  });
  const accounts: { cookie: string; id: string }[] = [];
  for (const [index, email] of emails.entries()) {
    const response = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email", headers: { origin },
      payload: { email, username: `${prefix}_${index}`, name: prefix, password: "Temporary budget test password" },
    });
    assert.equal(response.statusCode, 200, response.body);
    const setCookie = response.headers["set-cookie"];
    assert.ok(setCookie);
    const headers = Array.isArray(setCookie) ? setCookie : [setCookie];
    accounts.push({
      cookie: headers.map((header) => header.split(";")[0]).join("; "),
      id: response.json().user.id,
    });
  }
  const [first, second] = accounts;
  const valid = { date: "2026-12-04", description: "", type: "debit", amount: "125.50" };
  const create = (payload: InjectOptions["payload"], cookie = first.cookie) => request(cookie, {
    method: "POST", url: "/api/transactions", payload,
  });
  const list = (cookie = first.cookie) => request(cookie, { method: "GET", url: "/api/transactions" });
  const remove = (id: string, cookie = first.cookie) => request(cookie, {
    method: "DELETE", url: `/api/transactions/${id}`,
  });
  const transaction = (response: LightMyRequestResponse) => response.json<{ transaction: Transaction }>().transaction;
  let owned: Transaction;

  await t.test("every endpoint requires authentication before validation", async () => {
    for (const options of [
      { method: "GET", url: "/api/transactions" },
      { method: "POST", url: "/api/transactions", payload: { invalid: true } },
      { method: "DELETE", url: "/api/transactions/not-a-uuid" },
    ] satisfies InjectOptions[]) {
      const response = await request("", options);
      assert.equal(response.statusCode, 401, response.body);
      assert.deepEqual(response.json(), { error: "Unauthorized" });
      assert.equal(response.headers["cache-control"], "no-store");
    }
  });

  await t.test("new users have an empty collection", async () => {
    const response = await list();
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { transactions: [] });
  });

  await t.test("creation preserves exact values and hides ownership", async () => {
    const response = await create(valid);
    assert.equal(response.statusCode, 201, response.body);
    owned = transaction(response);
    assert.match(owned.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(response.json(), { transaction: { id: owned.id, ...valid } });
    assert.equal(response.headers["cache-control"], "no-store");
    const whitespace = await create({ ...valid, description: "  ", type: "credit" });
    assert.equal(whitespace.statusCode, 201, whitespace.body);
    assert.equal(transaction(whitespace).description, "  ");
    const result = await list();
    assert.ok(result.json<{ transactions: Transaction[] }>().transactions.some((value) => value.id === owned.id && value.amount === "125.50"));
  });

  await t.test("valid boundary amounts and calendar dates remain exact", async () => {
    for (const [date, amount] of [
      ["0001-01-01", "0.01"],
      ["2000-02-29", "9999999999.99"],
      ["2024-02-29", "0.10"],
      ["9999-12-31", "12.00"],
    ]) {
      const response = await create({ ...valid, date, amount });
      assert.equal(response.statusCode, 201, response.body);
      assert.equal(transaction(response).date, date);
      assert.equal(transaction(response).amount, amount);
    }
    const response = await list();
    const values = response.json<{ transactions: Transaction[] }>().transactions;
    assert.ok(values.some((value) => value.date === "0001-01-01" && value.amount === "0.01"));
    assert.ok(values.some((value) => value.date === "2000-02-29" && value.amount === "9999999999.99"));
  });

  await t.test("invalid dates, money, types, required fields, and unknown fields are rejected", async () => {
    const invalid: Record<string, unknown>[] = [
      ...["0000-01-01", "2025-02-29", "1900-02-29", "2026-04-31", "2026-13-01", "2026-01-00", "2026-1-01", "2026-12-04T00:00:00Z"].map((date) => ({ ...valid, date })),
      ...["0.00", "-1.00", "1", "1.0", "1.001", "01.00", "1e2", "10000000000.00", 1.25].map((amount) => ({ ...valid, amount })),
      { ...valid, type: "refund" },
      { ...valid, description: null },
      { ...valid, description: 123 },
      { ...valid, userId: second.id },
      { ...valid, checkNumber: "001" },
      ...Object.keys(valid).map((key) => {
        const input: Record<string, unknown> = { ...valid };
        delete input[key];
        return input;
      }),
    ];
    const before = (await list()).json<{ transactions: Transaction[] }>().transactions.length;
    for (const input of invalid) {
      const response = await create(input);
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
    }
    assert.equal((await list()).json<{ transactions: Transaction[] }>().transactions.length, before);
  });

  await t.test("lists are user-scoped and newest-date first with stable ID tie ordering", async () => {
    const other = await create(valid, second.cookie);
    assert.equal(other.statusCode, 201, other.body);
    const otherList = await list(second.cookie);
    assert.deepEqual(otherList.json(), { transactions: [transaction(other)] });
    const response = await list();
    const values = response.json<{ transactions: Transaction[] }>().transactions;
    const sorted = [...values].sort((a, b) =>
      b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    );
    assert.deepEqual(values, sorted);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.ok(!values.some((value) => value.id === transaction(other).id));
  });

  await t.test("hard deletion enforces ownership and returns exact statuses", async () => {
    const foreign = await remove(owned.id, second.cookie);
    const missing = await remove(randomUUID(), second.cookie);
    assert.equal(foreign.statusCode, 404, foreign.body);
    assert.equal(missing.statusCode, 404, missing.body);
    assert.deepEqual(foreign.json(), { error: "Transaction not found" });
    assert.deepEqual(foreign.json(), missing.json());
    assert.equal((await remove("not-a-uuid")).statusCode, 400);
    const response = await remove(owned.id);
    assert.equal(response.statusCode, 204, response.body);
    assert.equal(response.body, "");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal((await remove(owned.id)).statusCode, 404);
    assert.ok(!(await list()).json<{ transactions: Transaction[] }>().transactions.some((value) => value.id === owned.id));
  });

  await t.test("writes reject cross-site requests and allow non-browser clients", async () => {
    const kept = await create(valid);
    assert.equal(kept.statusCode, 201, kept.body);
    for (const headers of [
      { origin: "https://untrusted.example" },
      { origin: "null" },
      { origin, "sec-fetch-site": "cross-site" },
    ]) {
      const createResponse = await request(first.cookie, {
        method: "POST", url: "/api/transactions", payload: valid, headers,
      });
      const deleteResponse = await request(first.cookie, {
        method: "DELETE", url: `/api/transactions/${transaction(kept).id}`, headers,
      });
      for (const response of [createResponse, deleteResponse]) {
        assert.equal(response.statusCode, 403, response.body);
        assert.deepEqual(response.json(), { error: "Forbidden" });
      }
    }
    const created = await app.inject({
      method: "POST", url: "/api/transactions", payload: valid, headers: { cookie: first.cookie },
    });
    assert.equal(created.statusCode, 201, created.body);
    const deleted = await app.inject({
      method: "DELETE", url: `/api/transactions/${transaction(created).id}`, headers: { cookie: first.cookie },
    });
    assert.equal(deleted.statusCode, 204, deleted.body);
  });

  await t.test("rerunning application migrations preserves transactions and history", async () => {
    const before = (await list()).json();
    const client = await pool.connect();
    try {
      assert.equal((await migrateApp(client)).length, 0);
    } finally {
      client.release();
    }
    assert.deepEqual((await list()).json(), before);
    const history = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM app_migrations");
    assert.equal(history.rows[0].count, "1");
  });
});
