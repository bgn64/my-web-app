import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import type { Transaction } from "../src/transactions/queries.js";
import { addTransactions } from "../src/transactions/queries.js";
import { setupResourceTests } from "./resources.js";

test("monthly transaction pages filter dates, category and literal description before paging", async (t) => {
  const { request, accounts } = await setupResourceTests(t);
  const createBudget = async (year: number, month: number) => {
    const response = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year, month } });
    assert.equal(response.statusCode, 201, response.body);
    return response.json<{ monthlyBudget: { id: string } }>().monthlyBudget.id;
  };
  const budget = await createBudget(2026, 12);
  const other = await createBudget(2027, 1);
  const last = await createBudget(9999, 12);
  const itemResponse = await request({ method: "POST", url: `/api/monthly-budgets/${other}/income-group/items`, payload: { name: "Other month", amount: "0.00" } });
  const item = itemResponse.json<{ item: { id: string } }>().item.id;
  const create = async (date: string, description: string, assigned = false) => {
    const response = await request({ method: "POST", url: "/api/transactions", payload: { date, description, type: "credit", amount: "1.00" } });
    assert.equal(response.statusCode, 201, response.body);
    const transaction = response.json<{ transaction: Transaction }>().transaction;
    if (assigned) assert.equal((await request({ method: "PATCH", url: `/api/transactions/${transaction.id}`, payload: { budgetItemId: item } })).statusCode, 200);
    return transaction.id;
  };
  const first = await create("2026-12-01", "Sale 50%_off");
  const second = await create("2026-12-01", "sale 50%_OFF");
  await create("2026-12-02", "Sale 50xxoff");
  const assigned = await create("2026-12-31", "Sale 50%_off", true);
  await create("2027-01-01", "Sale 50%_off");
  const terminal = await create("9999-12-31", "Terminal");
  const url = `/api/monthly-budgets/${budget}/transactions?status=uncategorized&limit=1&search=${encodeURIComponent("50%_off")}`;
  const page1 = await request({ method: "GET", url });
  assert.equal(page1.statusCode, 200, page1.body);
  const body1 = page1.json<{ transactions: { id: string; budgetItemName: string | null }[]; nextCursor: string }>();
  assert.equal(body1.transactions.length, 1);
  assert.equal(body1.transactions[0].budgetItemName, null);
  assert.ok(body1.nextCursor);
  const page2 = (await request({ method: "GET", url: `${url}&cursor=${body1.nextCursor}` })).json<{ transactions: { id: string }[]; nextCursor: string | null }>();
  assert.deepEqual(new Set([body1.transactions[0].id, page2.transactions[0].id]), new Set([first, second]));
  assert.equal(page2.nextCursor, null);
  const categorized = await request({ method: "GET", url: `/api/monthly-budgets/${budget}/transactions?status=categorized` });
  assert.deepEqual(categorized.json<{ transactions: { id: string; budgetItemName: string }[] }>().transactions.map((entry) => [entry.id, entry.budgetItemName]), [[assigned, "Other month"]]);
  assert.equal((await request({ method: "PATCH", url: `/api/transactions/${assigned}`, payload: { budgetItemId: null } })).statusCode, 200);
  assert.deepEqual((await request({ method: "GET", url: `/api/monthly-budgets/${budget}/transactions?status=categorized` })).json().transactions, []);
  const lastPage = await request({ method: "GET", url: `/api/monthly-budgets/${last}/transactions?status=uncategorized` });
  assert.deepEqual(lastPage.json<{ transactions: { id: string }[] }>().transactions.map((entry) => entry.id), [terminal]);
  assert.equal((await request({ method: "GET", url }, accounts[1].cookie)).statusCode, 404);
  assert.equal((await request({ method: "GET", url }, "")).statusCode, 401);
  for (const query of ["", "?status=invalid", "?status=categorized&limit=101", "?status=categorized&cursor=bad"]) {
    assert.equal((await request({ method: "GET", url: `/api/monthly-budgets/${budget}/transactions${query}` })).statusCode, 400, query);
  }
});

test("cursor transaction pages preserve legacy lists and filter all-date budget assignments", async (t) => {
  const { request, accounts } = await setupResourceTests(t);
  const budgetResponse = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2026, month: 12 } });
  const budgetId = budgetResponse.json<{ monthlyBudget: { id: string } }>().monthlyBudget.id;
  const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${budgetId}/spending-groups`, payload: { name: "Group" } });
  const groupId = groupResponse.json<{ spendingGroup: { id: string } }>().spendingGroup.id;
  const itemResponse = await request({ method: "POST", url: `/api/monthly-budgets/${budgetId}/income-group/items`, payload: { name: "Income", amount: "0.00" } });
  const itemId = itemResponse.json<{ item: { id: string } }>().item.id;
  assert.equal((await request({ method: "POST", url: `/api/spending-groups/${groupId}/items`, payload: { name: "Unused spending", amount: "0.00" } })).statusCode, 201);
  for (const [index, date] of ["2026-12-01", "2026-12-01", "2020-01-01", "2030-01-01"].entries()) {
    const created = await request({ method: "POST", url: "/api/transactions", payload: { date, description: "", type: index % 2 ? "debit" : "credit", amount: "1.00" } });
    if (index !== 0) await request({ method: "PATCH", url: `/api/transactions/${created.json<{ transaction: Transaction }>().transaction.id}`, payload: { budgetItemId: itemId } });
  }
  const legacy = await request({ method: "GET", url: "/api/transactions" });
  assert.deepEqual(Object.keys(legacy.json()), ["transactions"]);
  const expected = legacy.json<{ transactions: Transaction[] }>().transactions;
  const collected: Transaction[] = [];
  let cursor: string | null = null;
  do {
    const page = await request({ method: "GET", url: `/api/transactions?limit=2${cursor ? `&cursor=${cursor}` : ""}` });
    assert.equal(page.statusCode, 200, page.body);
    const body = page.json<{ transactions: Transaction[]; nextCursor: string | null }>();
    collected.push(...body.transactions); cursor = body.nextCursor;
  } while (cursor);
  assert.deepEqual(collected, expected);
  const filtered = await request({ method: "GET", url: `/api/transactions?budgetId=${budgetId}&limit=50` });
  assert.deepEqual(filtered.json(), { transactions: expected.filter((entry) => entry.budgetItemId === itemId), nextCursor: null });
  assert.equal((await request({ method: "GET", url: `/api/transactions?budgetId=${budgetId}` }, accounts[1].cookie)).statusCode, 404);
  assert.deepEqual((await request({ method: "GET", url: "/api/transactions?limit=50" }, accounts[1].cookie)).json(), { transactions: [], nextCursor: null });
  for (const query of ["limit=0", "limit=101", "limit=abc", "cursor=abc", "budgetId=bad", `cursor=${Buffer.from("2026-02-30|bad").toString("base64url")}`]) {
    assert.equal((await request({ method: "GET", url: `/api/transactions?${query}` })).statusCode, 400, query);
  }
  assert.equal((await request({ method: "GET", url: "/api/transactions?cursor=bad" }, "")).statusCode, 401);
});

test("user-owned budget transactions", async (t) => {
  const { app, pool, origin, accounts, request: resourceRequest } = await setupResourceTests(t);
  const request = (cookie: string, options: InjectOptions) => resourceRequest(options, cookie);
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
  const categorize = (id: string, budgetItemId: string | null, cookie = first.cookie) => request(cookie, {
    method: "PATCH", url: `/api/transactions/${id}`, payload: { budgetItemId },
  });
  const category = async (month: number, cookie = first.cookie) => {
    const budget = await request(cookie, { method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month } });
    assert.equal(budget.statusCode, 201, budget.body);
    const budgetId = budget.json<{ monthlyBudget: { id: string } }>().monthlyBudget.id;
    const group = await request(cookie, { method: "POST", url: `/api/monthly-budgets/${budgetId}/spending-groups`, payload: { name: "Category" } });
    assert.equal(group.statusCode, 201, group.body);
    const groupId = group.json<{ spendingGroup: { id: string } }>().spendingGroup.id;
    const item = await request(cookie, { method: "POST", url: `/api/spending-groups/${groupId}/items`,
      payload: { name: "Salary", amount: "0.00" } });
    assert.equal(item.statusCode, 201, item.body);
    return { budgetId, groupId, itemId: item.json<{ item: { id: string } }>().item.id };
  };
  let owned: Transaction;

  await t.test("every endpoint requires authentication before validation", async () => {
    for (const options of [
      { method: "GET", url: "/api/transactions" },
      { method: "POST", url: "/api/transactions", payload: { invalid: true } },
      { method: "POST", url: "/api/transactions/bulk", payload: {} },
      { method: "PATCH", url: "/api/transactions/not-a-uuid", payload: {} },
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
    assert.deepEqual(response.json(), { transaction: { id: owned.id, ...valid, budgetItemId: null } });
    assert.equal(response.headers["cache-control"], "no-store");
    const whitespace = await create({ ...valid, description: "  ", type: "credit" });
    assert.equal(whitespace.statusCode, 201, whitespace.body);
    assert.equal(transaction(whitespace).description, "  ");
    const result = await list();
    assert.ok(result.json<{ transactions: Transaction[] }>().transactions.some((value) => value.id === owned.id && value.amount === "125.50"));
  });

  await t.test("bulk creation preserves input order, exact values, ownership, and allows the batch limit", async () => {
    const inputs = [
      { ...valid, date: "9999-12-31", amount: "9999999999.99" },
      { ...valid, date: "0001-01-01", amount: "0.01" },
      { ...valid, date: "0001-01-01", amount: "0.01" },
    ];
    const response = await request(first.cookie, { method: "POST", url: "/api/transactions/bulk",
      payload: { transactions: inputs } });
    assert.equal(response.statusCode, 201, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    const created = response.json<{ transactions: Transaction[] }>().transactions;
    assert.deepEqual(created, inputs.map((input, index) => ({ id: created[index].id, ...input, budgetItemId: null })));
    assert.equal(new Set(created.map((value) => value.id)).size, inputs.length);
    const other = (await list(second.cookie)).json<{ transactions: Transaction[] }>().transactions;
    assert.ok(!other.some((value) => created.some((row) => row.id === value.id)));
    const maximum = await request(first.cookie, { method: "POST", url: "/api/transactions/bulk",
      payload: { transactions: Array.from({ length: 1000 }, () => valid) } });
    assert.equal(maximum.statusCode, 201, maximum.body);
    assert.equal(maximum.json<{ transactions: Transaction[] }>().transactions.length, 1000);
  });

  await t.test("invalid bulk requests report row indexes and never partially insert", async () => {
    const before = (await list()).json();
    for (const [payload, index] of [
      [{ transactions: [valid, { ...valid, date: "2026-02-30" }] }, 1],
      [{ transactions: [valid, { ...valid, amount: "0.00" }] }, 1],
      [{ transactions: [{ ...valid, budgetItemId: null }] }, 0],
      [{ transactions: [valid, { ...valid, userId: second.id }] }, 1],
      [{ transactions: [] }, null],
      [{ transactions: Array.from({ length: 1001 }, () => valid) }, null],
      [{ transactions: "invalid" }, null],
      [{}, null],
      [{ transactions: [valid], extra: true }, null],
    ] as const) {
      const response = await request(first.cookie, { method: "POST", url: "/api/transactions/bulk", payload });
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
      const data = response.json<{ error: string; errors: { index: number | null; path: string; message: string }[] }>();
      assert.equal(data.error, "Invalid transaction batch");
      assert.equal(data.errors[0].index, index);
      assert.equal(typeof data.errors[0].path, "string");
      assert.equal(typeof data.errors[0].message, "string");
    }
    assert.deepEqual((await list()).json(), before);
    const oversized = await request(first.cookie, { method: "POST", url: "/api/transactions/bulk",
      payload: { transactions: [{ ...valid, description: "a".repeat(1024 * 1024) }] } });
    assert.equal(oversized.statusCode, 413, oversized.body);
    assert.deepEqual((await list()).json(), before);
    await assert.rejects(addTransactions(pool, first.id, [
      { ...valid, type: "debit" }, { ...valid, type: "debit", amount: "-1.00" },
    ]), { code: "23514" });
    assert.deepEqual((await list()).json(), before);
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
      { ...valid, budgetItemId: null },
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

  await t.test("categorization sets, replaces, and clears links without changing transaction values", async () => {
    const a = await category(1);
    const b = await category(2);
    for (const budgetItemId of [a.itemId, a.itemId, b.itemId, null, null]) {
      const response = await categorize(owned.id, budgetItemId);
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json(), { transaction: { ...owned, budgetItemId } });
      assert.equal(response.headers["cache-control"], "no-store");
      const saved = (await list()).json<{ transactions: Transaction[] }>().transactions.find((value) => value.id === owned.id);
      assert.deepEqual(saved, { ...owned, budgetItemId });
    }
  });

  await t.test("categorization rejects invalid input and missing or foreign resources without changing the link", async () => {
    const ownCategory = await category(3);
    const foreignCategory = await category(1, second.cookie);
    assert.equal((await categorize(owned.id, ownCategory.itemId)).statusCode, 200);
    for (const [id, itemId, cookie] of [
      [owned.id, foreignCategory.itemId, first.cookie],
      [owned.id, randomUUID(), first.cookie],
      [owned.id, foreignCategory.itemId, second.cookie],
      [owned.id, null, second.cookie],
      [randomUUID(), ownCategory.itemId, first.cookie],
      [randomUUID(), null, first.cookie],
    ] as const) {
      const response = await categorize(id, itemId, cookie);
      assert.equal(response.statusCode, 404, response.body);
      assert.deepEqual(response.json(), { error: "Transaction or budget item not found" });
      assert.equal(response.headers["cache-control"], "no-store");
    }
    for (const payload of [{}, { budgetItemId: "invalid" }, { budgetItemId: 1 }, { budgetItemId: false },
      { budgetItemId: null, description: "Changed" }]) {
      const response = await request(first.cookie, { method: "PATCH", url: `/api/transactions/${owned.id}`, payload });
      assert.equal(response.statusCode, 400, response.body);
    }
    assert.equal((await categorize("invalid", null)).statusCode, 400);
    assert.deepEqual((await list()).json<{ transactions: Transaction[] }>().transactions.find((value) => value.id === owned.id),
      { ...owned, budgetItemId: ownCategory.itemId });
    assert.equal((await categorize(owned.id, null)).statusCode, 200);
  });

  await t.test("item and ancestor deletion uncategorizes rather than deleting transactions", async () => {
    for (const [month, resource] of [[4, "budget-items"], [5, "spending-groups"], [6, "monthly-budgets"]] as const) {
      const target = await category(month);
      assert.equal((await categorize(owned.id, target.itemId)).statusCode, 200);
      const id = resource === "budget-items" ? target.itemId : resource === "spending-groups" ? target.groupId : target.budgetId;
      const response = await request(first.cookie, { method: "DELETE", url: `/api/${resource}/${id}` });
      assert.equal(response.statusCode, 204, response.body);
      assert.deepEqual((await list()).json<{ transactions: Transaction[] }>().transactions.find((value) => value.id === owned.id), owned);
    }
  });

  await t.test("categorization racing with item deletion returns not found without a dangling link", async () => {
    const target = await category(7);
    const blocker = await pool.connect();
    let update: ReturnType<typeof categorize> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("DELETE FROM budget_items WHERE id = $1", [target.itemId]);
      const { rows: [{ pid }] } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      update = categorize(owned.id, target.itemId);
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await pool.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'
               AND query LIKE '%UPDATE transactions SET budget_item_id%'
               AND $1::integer = ANY(pg_blocking_pids(pid))
           ) AS waiting`, [pid],
        );
        if (result.rows[0].waiting) { waiting = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(waiting, "Categorization must wait for the item deletion");
      await blocker.query("COMMIT");
      const response = await update;
      assert.equal(response.statusCode, 404, response.body);
      assert.deepEqual((await list()).json<{ transactions: Transaction[] }>().transactions.find((value) => value.id === owned.id), owned);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await update;
    }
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
      const patchResponse = await request(first.cookie, {
        method: "PATCH", url: `/api/transactions/${transaction(kept).id}`, payload: { budgetItemId: null }, headers,
      });
      const bulkResponse = await request(first.cookie, {
        method: "POST", url: "/api/transactions/bulk", payload: { transactions: [valid] }, headers,
      });
      for (const response of [createResponse, deleteResponse, patchResponse, bulkResponse]) {
        assert.equal(response.statusCode, 403, response.body);
        assert.deepEqual(response.json(), { error: "Forbidden" });
      }
    }
    const created = await app.inject({
      method: "POST", url: "/api/transactions", payload: valid, headers: { cookie: first.cookie },
    });
    assert.equal(created.statusCode, 201, created.body);
    const bulk = await app.inject({
      method: "POST", url: "/api/transactions/bulk", payload: { transactions: [valid] }, headers: { cookie: first.cookie },
    });
    assert.equal(bulk.statusCode, 201, bulk.body);
    const patched = await app.inject({
      method: "PATCH", url: `/api/transactions/${transaction(created).id}`,
      payload: { budgetItemId: null }, headers: { cookie: first.cookie },
    });
    assert.equal(patched.statusCode, 200, patched.body);
    const deleted = await app.inject({
      method: "DELETE", url: `/api/transactions/${transaction(created).id}`, headers: { cookie: first.cookie },
    });
    assert.equal(deleted.statusCode, 204, deleted.body);
  });

});
