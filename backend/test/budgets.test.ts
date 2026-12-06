import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { InjectOptions } from "fastify";
import { migrateApp } from "../src/app-migrations.js";
import type { MonthlyBudget, BudgetGroup, BudgetItem } from "../src/budgets/queries.js";
import { setupResourceTests } from "./resources.js";

test("monthly budget hierarchy", async (t) => {
  const { pool, app, origin, accounts, request } = await setupResourceTests(t);
  const cookies = accounts.map((account) => account.cookie);
  const createBudget = (year: number, month: number, cookie = cookies[0]) =>
    request({ method: "POST", url: "/api/monthly-budgets", payload: { year, month } }, cookie);
  const createGroup = (id: string, name = " Housing ", cookie = cookies[0]) =>
    request({ method: "POST", url: `/api/monthly-budgets/${id}/groups`, payload: { name } }, cookie);
  const createItem = (id: string, amount = "0.00", cookie = cookies[0]) =>
    request({ method: "POST", url: `/api/budget-item-groups/${id}/items`,
      payload: { name: " Rent ", type: "debit", amount } }, cookie);
  let budget: MonthlyBudget;
  let group: BudgetGroup;
  let item: BudgetItem;

  await t.test("all nine endpoints require authentication before validation", async () => {
    for (const options of [
      { method: "GET", url: "/api/monthly-budgets" },
      { method: "POST", url: "/api/monthly-budgets", payload: {} },
      { method: "DELETE", url: "/api/monthly-budgets/invalid" },
      { method: "GET", url: "/api/monthly-budgets/invalid/groups" },
      { method: "POST", url: "/api/monthly-budgets/invalid/groups", payload: {} },
      { method: "DELETE", url: "/api/budget-item-groups/invalid" },
      { method: "GET", url: "/api/budget-item-groups/invalid/items" },
      { method: "POST", url: "/api/budget-item-groups/invalid/items", payload: {} },
      { method: "DELETE", url: "/api/budget-items/invalid" },
    ] satisfies InjectOptions[]) {
      const response = await request(options, "");
      assert.equal(response.statusCode, 401, response.body);
      assert.deepEqual(response.json(), { error: "Unauthorized" });
      assert.equal(response.headers["cache-control"], "no-store");
    }
  });

  await t.test("create/list exact hierarchy with empty parents, trimmed names, and exact amounts", async () => {
    const empty = await request({ method: "GET", url: "/api/monthly-budgets" });
    assert.equal(empty.statusCode, 200);
    assert.deepEqual(empty.json(), { monthlyBudgets: [] });
    const created = await createBudget(2026, 12);
    assert.equal(created.statusCode, 201, created.body);
    budget = created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    assert.deepEqual(created.json(), { monthlyBudget: { id: budget.id, year: 2026, month: 12 } });
    assert.equal(created.headers["cache-control"], "no-store");
    assert.deepEqual((await request({ method: "GET", url: `/api/monthly-budgets/${budget.id}/groups` })).json(), { groups: [] });
    const groupResponse = await createGroup(budget.id);
    assert.equal(groupResponse.statusCode, 201, groupResponse.body);
    group = groupResponse.json<{ group: BudgetGroup }>().group;
    assert.deepEqual(groupResponse.json(), { group: { id: group.id, monthlyBudgetId: budget.id, name: "Housing" } });
    assert.deepEqual((await request({ method: "GET", url: `/api/budget-item-groups/${group.id}/items` })).json(), { items: [] });
    const itemResponse = await createItem(group.id);
    assert.equal(itemResponse.statusCode, 201, itemResponse.body);
    item = itemResponse.json<{ item: BudgetItem }>().item;
    assert.deepEqual(itemResponse.json(), { item: { id: item.id, groupId: group.id, name: "Rent", type: "debit", amount: "0.00" } });
    const max = await request({ method: "POST", url: `/api/budget-item-groups/${group.id}/items`,
      payload: { name: " Salary ", type: "credit", amount: "9999999999.99" } });
    assert.equal(max.statusCode, 201, max.body);
    assert.equal(max.json<{ item: BudgetItem }>().item.amount, "9999999999.99");
    const duplicateName = await createItem(group.id);
    assert.equal(duplicateName.statusCode, 201, duplicateName.body);
    const duplicateGroup = await createGroup(budget.id);
    assert.equal(duplicateGroup.statusCode, 201, duplicateGroup.body);
    const groups = (await request({ method: "GET", url: `/api/monthly-budgets/${budget.id}/groups` })).json<{ groups: BudgetGroup[] }>().groups;
    assert.deepEqual(groups.map((value) => value.id), groups.map((value) => value.id).sort());
    const items = (await request({ method: "GET", url: `/api/budget-item-groups/${group.id}/items` })).json<{ items: BudgetItem[] }>().items;
    assert.deepEqual(items.map((value) => value.id), items.map((value) => value.id).sort());
    assert.ok(items.some((value) => value.amount === "0.00"));
  });

  await t.test("period uniqueness, concurrency, bounds, and newest-first ordering", async () => {
    const duplicate = await createBudget(2026, 12);
    assert.equal(duplicate.statusCode, 409, duplicate.body);
    assert.deepEqual(duplicate.json(), { error: "Monthly budget already exists" });
    assert.equal((await createBudget(2026, 12, cookies[1])).statusCode, 201);
    const parallel = await Promise.all([createBudget(2027, 1), createBudget(2027, 1)]);
    assert.deepEqual(parallel.map((value) => value.statusCode).sort(), [201, 409]);
    assert.equal((await createBudget(1, 1)).statusCode, 201);
    assert.equal((await createBudget(9999, 12)).statusCode, 201);
    assert.equal((await createBudget(2026, 11)).statusCode, 201);
    const values = (await request({ method: "GET", url: "/api/monthly-budgets" })).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets;
    assert.deepEqual(values, [...values].sort((a, b) => b.year - a.year || b.month - a.month));
  });

  await t.test("item creation locks ancestors first during concurrent budget deletion", async () => {
    const created = await createBudget(2027, 2);
    assert.equal(created.statusCode, 201, created.body);
    const parent = created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    const groupResponse = await createGroup(parent.id);
    assert.equal(groupResponse.statusCode, 201, groupResponse.body);
    const child = groupResponse.json<{ group: BudgetGroup }>().group;
    const blocker = await pool.connect();
    let insertion: ReturnType<typeof createItem> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SET LOCAL statement_timeout = '5s'");
      await blocker.query("SELECT id FROM monthly_budgets WHERE id = $1 FOR UPDATE", [parent.id]);
      const { rows: [{ pid }] } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      insertion = createItem(child.id);
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await pool.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'
               AND query LIKE '%INSERT INTO budget_items%'
               AND $1::integer = ANY(pg_blocking_pids(pid))
           ) AS waiting`,
          [pid],
        );
        if (result.rows[0].waiting) { waiting = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(waiting, "Item insertion must wait for the ancestor lock");
      await blocker.query("DELETE FROM monthly_budgets WHERE id = $1", [parent.id]);
      await blocker.query("COMMIT");
      const response = await insertion;
      assert.equal(response.statusCode, 404, response.body);
      assert.deepEqual(response.json(), { error: "Budget item group not found" });
      assert.equal((await pool.query("SELECT id FROM budget_items WHERE group_id = $1", [child.id])).rowCount, 0);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await insertion;
    }
  });

  await t.test("strict validation rejects bad payloads without changing transactions", async () => {
    for (const payload of [
      {}, { year: 2026 }, { year: "2026", month: 1 }, { year: 0, month: 1 },
      { year: 10000, month: 1 }, { year: 2026.5, month: 1 },
      { year: 2026, month: 0 }, { year: 2026, month: 13 }, { year: 2026, month: "1" },
      { year: 2026, month: 1, userId: randomUUID() },
    ]) {
      const response = await request({ method: "POST", url: "/api/monthly-budgets", payload });
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
    }
    for (const payload of [{}, { name: "" }, { name: " \t\n " }, { name: null }, { name: 1 }, { name: "Valid", monthlyBudgetId: budget.id }]) {
      assert.equal((await request({ method: "POST", url: `/api/monthly-budgets/${budget.id}/groups`, payload })).statusCode, 400);
    }
    const valid = { name: "Rent", type: "debit", amount: "0.00" };
    for (const payload of [
      {}, { ...valid, name: " \t " }, { ...valid, type: "refund" },
      { ...valid, groupId: group.id },
      ...["-1.00", "1.001", "1.0", "01.00", "1e2", "10000000000.00", 1.25].map((amount) => ({ ...valid, amount })),
      { name: "Rent", type: "debit" }, { type: "debit", amount: "0.00" },
    ]) {
      const response = await request({ method: "POST", url: `/api/budget-item-groups/${group.id}/items`, payload });
      assert.equal(response.statusCode, 400, response.body);
    }
    for (const url of ["/api/monthly-budgets/invalid", "/api/budget-item-groups/invalid", "/api/budget-items/invalid"]) {
      assert.equal((await request({ method: "DELETE", url })).statusCode, 400);
    }
    const zeroTransaction = await request({ method: "POST", url: "/api/transactions",
      payload: { date: "2026-12-05", description: "", type: "debit", amount: "0.00" } });
    assert.equal(zeroTransaction.statusCode, 400, zeroTransaction.body);
  });

  await t.test("cross-user parents and resources are indistinguishable from missing ones", async () => {
    for (const [foreign, missing, method, payload, message] of [
      [`/api/monthly-budgets/${budget.id}/groups`, `/api/monthly-budgets/${randomUUID()}/groups`, "GET", undefined, "Monthly budget not found"],
      [`/api/monthly-budgets/${budget.id}/groups`, `/api/monthly-budgets/${randomUUID()}/groups`, "POST", { name: "Other" }, "Monthly budget not found"],
      [`/api/budget-item-groups/${group.id}/items`, `/api/budget-item-groups/${randomUUID()}/items`, "GET", undefined, "Budget item group not found"],
      [`/api/budget-item-groups/${group.id}/items`, `/api/budget-item-groups/${randomUUID()}/items`, "POST", { name: "Other", type: "debit", amount: "1.00" }, "Budget item group not found"],
      [`/api/monthly-budgets/${budget.id}`, `/api/monthly-budgets/${randomUUID()}`, "DELETE", undefined, "Monthly budget not found"],
      [`/api/budget-item-groups/${group.id}`, `/api/budget-item-groups/${randomUUID()}`, "DELETE", undefined, "Budget item group not found"],
      [`/api/budget-items/${item.id}`, `/api/budget-items/${randomUUID()}`, "DELETE", undefined, "Budget item not found"],
    ] as const) {
      const actual = await request({ method, url: foreign, payload }, cookies[1]);
      const absent = await request({ method, url: missing, payload }, cookies[1]);
      assert.equal(actual.statusCode, 404, actual.body);
      assert.equal(absent.statusCode, 404, absent.body);
      assert.deepEqual(actual.json(), { error: message });
      assert.deepEqual(actual.json(), absent.json());
      assert.equal(actual.headers["cache-control"], "no-store");
    }
    const otherList = (await request({ method: "GET", url: "/api/monthly-budgets" }, cookies[1])).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets;
    assert.equal(otherList.length, 1);
    assert.notEqual(otherList[0].id, budget.id);
  });

  await t.test("mutation origin protection and missing Origin for non-browser clients", async () => {
    for (const headers of [{ origin: "https://untrusted.example" }, { origin: "null" }, { origin, "sec-fetch-site": "cross-site" }]) {
      for (const options of [
        { method: "POST", url: "/api/monthly-budgets", payload: { year: 2028, month: 1 } },
        { method: "POST", url: `/api/monthly-budgets/${budget.id}/groups`, payload: { name: "Other" } },
        { method: "POST", url: `/api/budget-item-groups/${group.id}/items`, payload: { name: "Other", type: "debit", amount: "1.00" } },
        { method: "DELETE", url: `/api/monthly-budgets/${budget.id}` },
        { method: "DELETE", url: `/api/budget-item-groups/${group.id}` },
        { method: "DELETE", url: `/api/budget-items/${item.id}` },
      ] satisfies InjectOptions[]) {
        const response = await request({ ...options, headers });
        assert.equal(response.statusCode, 403, response.body);
        assert.deepEqual(response.json(), { error: "Forbidden" });
        assert.equal(response.headers["cache-control"], "no-store");
      }
    }
    const created = await app.inject({ method: "POST", url: "/api/monthly-budgets",
      headers: { cookie: cookies[0] }, payload: { year: 2028, month: 1 } });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal((await app.inject({ method: "DELETE",
      url: `/api/monthly-budgets/${created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget.id}`,
      headers: { cookie: cookies[0] } })).statusCode, 204);
  });

  await t.test("migration rerun preserves transactions, hierarchy, and history", async () => {
    const transaction = await request({ method: "POST", url: "/api/transactions",
      payload: { date: "2026-12-05", description: "", type: "credit", amount: "1.00" } });
    assert.equal(transaction.statusCode, 201, transaction.body);
    const linked = await request({ method: "PATCH",
      url: `/api/transactions/${transaction.json<{ transaction: { id: string } }>().transaction.id}`,
      payload: { budgetItemId: item.id } });
    assert.equal(linked.statusCode, 200, linked.body);
    const snapshot = async () => Promise.all([
      "/api/transactions",
      "/api/monthly-budgets",
      `/api/monthly-budgets/${budget.id}/groups`,
      `/api/budget-item-groups/${group.id}/items`,
    ].map(async (url) => {
      const response = await request({ method: "GET", url });
      assert.equal(response.statusCode, 200, response.body);
      return response.json();
    }));
    const before = await snapshot();
    const history = await pool.query<{ name: string }>("SELECT name FROM app_migrations ORDER BY id");
    assert.equal(history.rows.filter((row) => row.name === "1796446242411_create-transactions").length, 1);
    const client = await pool.connect();
    try { assert.equal((await migrateApp(client)).length, 0); } finally { client.release(); }
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual((await pool.query("SELECT name FROM app_migrations ORDER BY id")).rows, history.rows);
    assert.equal((await request({ method: "DELETE",
      url: `/api/transactions/${transaction.json<{ transaction: { id: string } }>().transaction.id}` })).statusCode, 204);
  });

  await t.test("hard deletion cascades only to descendants, not transactions or other budgets", async () => {
    const transaction = await request({ method: "POST", url: "/api/transactions",
      payload: { date: "2026-12-05", description: "", type: "credit", amount: "1.00" } });
    assert.equal(transaction.statusCode, 201);
    const siblingResponse = await createGroup(budget.id, "Sibling");
    const sibling = siblingResponse.json<{ group: BudgetGroup }>().group;
    const siblingItemResponse = await createItem(sibling.id);
    const siblingItem = siblingItemResponse.json<{ item: BudgetItem }>().item;
    const deletedItem = await request({ method: "DELETE", url: `/api/budget-items/${item.id}` });
    assert.equal(deletedItem.statusCode, 204);
    assert.equal(deletedItem.body, "");
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [item.id])).rowCount, 0);
    assert.equal((await request({ method: "DELETE", url: `/api/budget-items/${item.id}` })).statusCode, 404);
    const deletedGroup = await request({ method: "DELETE", url: `/api/budget-item-groups/${group.id}` });
    assert.equal(deletedGroup.statusCode, 204);
    assert.equal(deletedGroup.body, "");
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE group_id = $1", [group.id])).rowCount, 0);
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [siblingItem.id])).rowCount, 1);
    assert.equal((await request({ method: "DELETE", url: `/api/budget-item-groups/${group.id}` })).statusCode, 404);
    const deletedBudget = await request({ method: "DELETE", url: `/api/monthly-budgets/${budget.id}` });
    assert.equal(deletedBudget.statusCode, 204);
    assert.equal(deletedBudget.body, "");
    assert.equal(deletedBudget.headers["cache-control"], "no-store");
    assert.equal((await pool.query("SELECT id FROM budget_item_groups WHERE monthly_budget_id = $1", [budget.id])).rowCount, 0);
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [siblingItem.id])).rowCount, 0);
    assert.equal((await request({ method: "DELETE", url: `/api/monthly-budgets/${budget.id}` })).statusCode, 404);
    assert.ok((await request({ method: "GET", url: "/api/monthly-budgets" })).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets.length > 0);
    assert.equal((await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: unknown[] }>().transactions.length, 1);
    assert.equal((await request({ method: "GET", url: "/api/monthly-budgets" }, cookies[1])).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets.length, 1);
  });
});
