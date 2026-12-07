import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { InjectOptions } from "fastify";
import { migrateApp } from "../src/app-migrations.js";
import { budgetDetail, copyBudget, type MonthlyBudget, type SpendingGroup, type BudgetItem } from "../src/budgets/queries.js";
import { setupResourceTests } from "./resources.js";
import { createTestPool } from "./database.js";

test("item names are unique within each budget across roles and concurrent writes", async (t) => {
  const { request } = await setupResourceTests(t);
  const budget = async (month: number) => {
    const response = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2026, month } });
    return response.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
  };
  const first = await budget(1);
  const second = await budget(2);
  const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${first.id}/spending-groups`, payload: { name: "Group" } });
  const group = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
  const incomePath = `/api/monthly-budgets/${first.id}/income-group/items`;
  const spendingPath = `/api/spending-groups/${group.id}/items`;
  const add = (url: string, name: string) => request({ method: "POST", url, payload: { name, amount: "0.00" } });
  const original = await add(incomePath, " Rent ");
  assert.equal(original.statusCode, 201, original.body);
  const id = original.json<{ item: BudgetItem }>().item.id;
  assert.equal((await add(spendingPath, " rEnT ")).statusCode, 409);
  assert.equal((await add(`/api/monthly-budgets/${second.id}/income-group/items`, "rent")).statusCode, 201);
  assert.equal((await request({ method: "PATCH", url: `/api/budget-items/${id}`, payload: { name: " RENT " } })).statusCode, 200);
  const another = await add(spendingPath, "Other");
  const anotherId = another.json<{ item: BudgetItem }>().item.id;
  assert.equal((await request({ method: "PATCH", url: `/api/budget-items/${anotherId}`, payload: { name: "rent" } })).statusCode, 409);
  const parallel = await Promise.all([add(incomePath, "Parallel"), add(spendingPath, "parallel")]);
  assert.deepEqual(parallel.map((response) => response.statusCode).sort(), [201, 409]);
});

test("renaming items and spending groups preserves membership, amounts, and assignments", async (t) => {
  const { request, pool, accounts } = await setupResourceTests(t);
  const budgetResponse = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2026, month: 12 } });
  const budget = budgetResponse.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
  const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${budget.id}/spending-groups`, payload: { name: "Housing" } });
  const group = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
  const items: BudgetItem[] = [];
  for (const [index, url] of [`/api/spending-groups/${group.id}/items`, `/api/monthly-budgets/${budget.id}/income-group/items`].entries()) {
    const response = await request({ method: "POST", url, payload: { name: `Original ${index}`, amount: "100.00" } });
    items.push(response.json<{ item: BudgetItem }>().item);
  }
  const transactions: string[] = [];
  for (const item of items) {
    const response = await request({ method: "POST", url: "/api/transactions", payload: { date: "2020-01-01", description: "", type: "credit", amount: "5.00" } });
    const id = response.json<{ transaction: { id: string } }>().transaction.id;
    transactions.push(id);
    assert.equal((await request({ method: "PATCH", url: `/api/transactions/${id}`, payload: { budgetItemId: item.id } })).statusCode, 200);
  }
  for (const url of [`/api/spending-groups/${group.id}`, ...items.map((item) => `/api/budget-items/${item.id}`)]) {
    const options = { method: "PATCH", url, payload: { name: "Renamed" } } satisfies InjectOptions;
    assert.equal((await request(options, "")).statusCode, 401);
    assert.equal((await request(options, accounts[1].cookie)).statusCode, 404);
    assert.equal((await request({ ...options, headers: { origin: "https://foreign.example" } })).statusCode, 403);
    for (const payload of [{}, { name: " \t " }, { name: 1 }, { name: null }, { name: "New", spendingGroupId: null }]) {
      assert.equal((await request({ ...options, payload })).statusCode, 400);
    }
    assert.equal((await request({ ...options, url: url.replace(/[^/]+$/, randomUUID()) })).statusCode, 404);
    assert.equal((await request({ ...options, url: url.replace(/[^/]+$/, "invalid") })).statusCode, 400);
  }
  const renamedGroup = await request({ method: "PATCH", url: `/api/spending-groups/${group.id}`, payload: { name: " Home " } });
  assert.equal(renamedGroup.statusCode, 200);
  assert.deepEqual(renamedGroup.json(), { spendingGroup: { ...group, name: "Home" } });
  for (const [index, item] of items.entries()) {
    const name = index === 0 ? "Rent" : "Salary";
    const response = await request({ method: "PATCH", url: `/api/budget-items/${item.id}`, payload: { name: ` ${name} ` } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { item: { ...item, name } });
  }
  const combined = await request({ method: "PATCH", url: `/api/budget-items/${items[0].id}`, payload: { name: "Mortgage", amount: "123.45" } });
  assert.equal(combined.statusCode, 200);
  assert.deepEqual(combined.json(), { item: { ...items[0], name: "Mortgage", amount: "123.45" } });
  const detail = await budgetDetail(pool, accounts[0].id, budget.id);
  assert.ok(detail);
  assert.deepEqual(detail.incomeGroup.items, [{ ...items[1], name: "Salary", actualAmount: "5.00" }]);
  assert.deepEqual(detail.spendingGroups, [{ ...group, name: "Home", items: [{ ...items[0], name: "Mortgage", amount: "123.45", actualAmount: "-5.00" }] }]);
  const assignments = await pool.query<{ id: string; budget_item_id: string }>(
    "SELECT id, budget_item_id FROM transactions WHERE id = ANY($1::uuid[])", [transactions],
  );
  for (const [index, id] of transactions.entries()) {
    assert.equal(assignments.rows.find((row) => row.id === id)?.budget_item_id, items[index].id);
  }
});

test("legacy migration preserves income/spending IDs and assignments and enforces same-budget membership", async () => {
  const pool = createTestPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const schema = `income_migration_${randomUUID().replaceAll("-", "")}`;
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path TO ${schema}`);
    await client.query('CREATE TABLE "user" (id TEXT PRIMARY KEY)');
    for (const name of ["1796446242411_create-transactions", "1796497268801_create-budget-hierarchy", "1796530050163_categorize-transactions"]) {
      const sql = await readFile(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8");
      await client.query(sql.split("-- Down Migration")[0]);
    }
    const [budget, otherBudget, mixed, incomeOnly, empty, expense, income, secondIncome, transaction] = Array.from({ length: 9 }, () => randomUUID());
    await client.query(`INSERT INTO "user" VALUES ('owner'), ('other')`);
    await client.query("INSERT INTO monthly_budgets (id,user_id,year,month) VALUES ($1,'owner',2026,12),($2,'other',2026,12)", [budget, otherBudget]);
    await client.query("INSERT INTO budget_item_groups (id,monthly_budget_id,name) VALUES ($1,$4,'Mixed'),($2,$4,'Mixed'),($3,$4,'Empty')", [mixed, incomeOnly, empty, budget]);
    await client.query(`INSERT INTO budget_items (id,group_id,name,type,amount)
      VALUES ($1,$4,'Rent','debit',123.45),($2,$4,'Salary','credit',2000.00),($3,$5,'Salary','credit',0.00)`,
    [expense, income, secondIncome, mixed, incomeOnly]);
    await client.query(`INSERT INTO transactions (id,user_id,date,description,type,amount,budget_item_id)
      VALUES ($1,'owner','2020-01-01','Retain','debit',1.23,$2)`, [transaction, income]);
    const sql = await readFile(new URL("../migrations/1796615314515_implicit-income-spending-groups.sql", import.meta.url), "utf8");
    await client.query(sql.split("-- Down Migration")[0]);
    await client.query("SAVEPOINT downgrade");
    await assert.rejects(client.query(sql.split("-- Down Migration")[1]), /forward-only/);
    await client.query("ROLLBACK TO SAVEPOINT downgrade");
    assert.equal((await client.query("SELECT id FROM spending_groups")).rowCount, 3);
    const items = await client.query<{ id: string; monthly_budget_id: string; spending_group_id: string | null; amount: string }>("SELECT id, monthly_budget_id, spending_group_id, amount::text FROM budget_items ORDER BY id");
    assert.deepEqual(new Set(items.rows.map((item) => item.id)), new Set([expense, income, secondIncome]));
    assert.ok(items.rows.every((item) => item.monthly_budget_id === budget));
    assert.equal(items.rows.find((item) => item.id === expense)?.spending_group_id, mixed);
    assert.equal(items.rows.find((item) => item.id === income)?.spending_group_id, null);
    assert.equal(items.rows.find((item) => item.id === income)?.amount, "2000.00");
    assert.equal(items.rows.find((item) => item.id === secondIncome)?.amount, "0.00");
    assert.equal((await client.query("SELECT budget_item_id FROM transactions WHERE id=$1", [transaction])).rows[0].budget_item_id, income);
    await client.query("SAVEPOINT invalid_membership");
    await assert.rejects(client.query("UPDATE budget_items SET monthly_budget_id=$1 WHERE id=$2", [otherBudget, expense]), { code: "23503" });
    await client.query("ROLLBACK TO SAVEPOINT invalid_membership");
    await client.query("UPDATE budget_items SET name=$1 WHERE id=$2", [" salary\u00a0", secondIncome]);
    const uniqueSql = (await readFile(new URL("../migrations/1796700000000_unique-budget-item-names.sql", import.meta.url), "utf8")).split("-- Down Migration")[0];
    await client.query("SAVEPOINT duplicate_names");
    await assert.rejects(client.query(uniqueSql), /Duplicate budget item names exist/);
    await client.query("ROLLBACK TO SAVEPOINT duplicate_names");
    await client.query("UPDATE budget_items SET name='Second salary' WHERE id=$1", [secondIncome]);
    await client.query(uniqueSql);
    await client.query("SAVEPOINT duplicate_after_migration");
    await assert.rejects(client.query("UPDATE budget_items SET name=' SALARY ' WHERE id=$1", [secondIncome]), { code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT duplicate_after_migration");
    await client.query("DELETE FROM spending_groups WHERE id=$1", [mixed]);
    assert.equal((await client.query("SELECT id FROM budget_items WHERE id=$1", [expense])).rowCount, 0);
    assert.equal((await client.query("SELECT id FROM budget_items WHERE id=$1", [income])).rowCount, 1);
    await client.query("DELETE FROM monthly_budgets WHERE id=$1", [budget]);
    assert.equal((await client.query("SELECT id FROM budget_items")).rowCount, 0);
    assert.equal((await client.query("SELECT budget_item_id FROM transactions WHERE id=$1", [transaction])).rows[0].budget_item_id, null);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});

test("frontend budget contracts provide actuals, persistent edits, and atomic previous-month copy", async (t) => {
  const { request, accounts, pool } = await setupResourceTests(t);
  const sourceResponse = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2026, month: 12 } });
  const source = sourceResponse.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
  const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${source.id}/spending-groups`, payload: { name: "Mixed" } });
  const group = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
  await request({ method: "POST", url: `/api/monthly-budgets/${source.id}/spending-groups`, payload: { name: "Mixed" } });
  const created = await request({ method: "POST", url: `/api/spending-groups/${group.id}/items`, payload: { name: "Rent", amount: "100.00" } });
  const item = created.json<{ item: BudgetItem }>().item;
  const transactionResponse = await request({ method: "POST", url: "/api/transactions", payload: { date: "2020-01-01", description: "Refund", type: "credit", amount: "5.00" } });
  const transactionId = transactionResponse.json<{ transaction: { id: string } }>().transaction.id;
  await request({ method: "PATCH", url: `/api/transactions/${transactionId}`, payload: { budgetItemId: item.id } });

  await t.test("new read and edit routes enforce session and ownership", async () => {
    for (const options of [
      { method: "GET", url: `/api/monthly-budgets/${source.id}` },
      { method: "PATCH", url: `/api/budget-items/${item.id}`, payload: { amount: "0.00" } },
    ] satisfies InjectOptions[]) {
      assert.equal((await request(options, "")).statusCode, 401);
      assert.equal((await request(options, accounts[1].cookie)).statusCode, 404);
    }
    assert.equal((await request({ method: "PATCH", url: `/api/budget-items/${item.id}`, headers: { origin: "https://foreign.example" }, payload: { amount: "0.00" } })).statusCode, 403);
  });

  await t.test("income APIs infer membership, reject legacy fields, and survive spending-group deletion", async (t) => {
    const { request, pool, accounts } = await setupResourceTests(t);
    const created = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2029, month: 1 } });
    const budget = created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    const path = `/api/monthly-budgets/${budget.id}/income-group`;
    assert.deepEqual((await request({ method: "GET", url: path })).json(), { incomeGroup: { monthlyBudgetId: budget.id, items: [] } });
    for (const method of ["GET", "POST"] as const) {
      const options = { method, url: `${path}${method === "POST" ? "/items" : ""}`, ...(method === "POST" ? { payload: { name: "Salary", amount: "0.00" } } : {}) };
      assert.equal((await request(options, "")).statusCode, 401);
      assert.equal((await request(options, accounts[1].cookie)).statusCode, 404);
    }
    assert.equal((await request({ method: "POST", url: `${path}/items`, headers: { origin: "https://foreign.example" }, payload: { name: "Salary", amount: "0.00" } })).statusCode, 403);
    for (const payload of [{ name: "Salary", type: "credit", amount: "0.00" }, { name: "Salary", amount: "0.00", spendingGroupId: null }, { name: " ", amount: "0.00" }]) {
      assert.equal((await request({ method: "POST", url: `${path}/items`, payload })).statusCode, 400);
    }
    const itemResponse = await request({ method: "POST", url: `${path}/items`, payload: { name: " Salary ", amount: "0.00" } });
    assert.equal(itemResponse.statusCode, 201);
    const item = itemResponse.json<{ item: BudgetItem }>().item;
    assert.deepEqual(item, { id: item.id, monthlyBudgetId: budget.id, spendingGroupId: null, name: "Salary", amount: "0.00" });
    assert.equal((await request({ method: "PATCH", url: `/api/budget-items/${item.id}`, payload: { amount: "12.34" } })).statusCode, 200);
    const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${budget.id}/spending-groups`, payload: { name: "Income" } });
    const group = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
    await request({ method: "POST", url: `/api/spending-groups/${group.id}/items`, payload: { name: "Expense", amount: "0.00" } });
    assert.equal((await request({ method: "DELETE", url: `/api/spending-groups/${group.id}` })).statusCode, 204);
    assert.deepEqual((await request({ method: "GET", url: path })).json(), { incomeGroup: { monthlyBudgetId: budget.id, items: [{ ...item, amount: "12.34", actualAmount: "0.00" }] } });
    for (const options of [
      { method: "GET", url: `/api/monthly-budgets/${budget.id}/groups` },
      { method: "POST", url: `/api/monthly-budgets/${budget.id}/groups`, payload: { name: "Old" } },
      { method: "GET", url: `/api/budget-item-groups/${group.id}/items` },
      { method: "POST", url: `/api/budget-item-groups/${group.id}/items`, payload: { name: "Old", amount: "0.00" } },
      { method: "DELETE", url: `/api/budget-item-groups/${group.id}` },
    ] satisfies InjectOptions[]) assert.equal((await request(options)).statusCode, 404);
    const blocker = await pool.connect();
    let insertion: ReturnType<typeof request> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SET LOCAL statement_timeout = '5s'");
      await blocker.query("SELECT id FROM monthly_budgets WHERE id=$1 FOR UPDATE", [budget.id]);
      const { rows: [{ pid }] } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      insertion = request({ method: "POST", url: `${path}/items`, payload: { name: "Late", amount: "0.00" } });
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await pool.query<{ waiting: boolean }>(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'
          AND query LIKE '%INSERT INTO budget_items%' AND $1::integer=ANY(pg_blocking_pids(pid))
        ) AS waiting`, [pid]);
        if (result.rows[0].waiting) { waiting = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(waiting);
      await blocker.query("DELETE FROM monthly_budgets WHERE id=$1", [budget.id]);
      await blocker.query("COMMIT");
      assert.equal((await insertion).statusCode, 404);
      assert.equal((await pool.query("SELECT id FROM budget_items WHERE monthly_budget_id=$1", [budget.id])).rowCount, 0);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await insertion;
    }
  });
  await t.test("amount PATCH preserves identity and categories and validates exact amounts", async () => {
    for (const amount of ["0.00", "9999999999.99", "123.45"]) {
      const response = await request({ method: "PATCH", url: `/api/budget-items/${item.id}`, payload: { amount } });
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json(), { item: { ...item, amount } });
    }
    for (const payload of [{ amount: "-1.00" }, { amount: "1.001" }, { amount: 1 }, { amount: "10000000000.00" }, { amount: "1.00", type: "debit" }, {}]) {
      assert.equal((await request({ method: "PATCH", url: `/api/budget-items/${item.id}`, payload })).statusCode, 400);
    }
    const rows = await pool.query<{ budget_item_id: string }>("SELECT budget_item_id FROM transactions WHERE id = $1", [transactionId]);
    assert.equal(rows.rows[0].budget_item_id, item.id);
  });
  await t.test("detail includes signed actuals, stable ordering, and empty groups", async () => {
    const response = await request({ method: "GET", url: `/api/monthly-budgets/${source.id}` });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    const detail = response.json<NonNullable<Awaited<ReturnType<typeof budgetDetail>>>>();
    assert.deepEqual(Object.keys(detail).sort(), ["incomeGroup", "monthlyBudget", "spendingGroups"]);
    assert.deepEqual(detail.incomeGroup, { monthlyBudgetId: source.id, items: [] });
    assert.equal(detail.spendingGroups.length, 2);
    assert.deepEqual(detail.spendingGroups.map((entry) => entry.id), detail.spendingGroups.map((entry) => entry.id).sort());
    assert.ok(detail.spendingGroups.some((entry) => entry.items.length === 0));
    assert.deepEqual(detail.spendingGroups.flatMap((entry) => entry.items), [{ ...item, amount: "123.45", actualAmount: "-5.00" }]);
  });
  await t.test("actuals net both transaction types across dates, exclude unrelated records, and retain exact large totals", async () => {
    const created = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2028, month: 1 } });
    const parent = created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    const empty = await request({ method: "GET", url: `/api/monthly-budgets/${parent.id}` });
    assert.deepEqual(empty.json(), { monthlyBudget: parent, incomeGroup: { monthlyBudgetId: parent.id, items: [] }, spendingGroups: [] });
    const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${parent.id}/spending-groups`, payload: { name: "Actuals" } });
    const child = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
    const items: BudgetItem[] = [];
    for (const [name, type] of [["Expense", "debit"], ["Income", "credit"], ["Unused", "debit"], ["Large", "debit"]] as const) {
      const response = await request({ method: "POST", url: type === "credit" ? `/api/monthly-budgets/${parent.id}/income-group/items` : `/api/spending-groups/${child.id}/items`, payload: { name, amount: "0.00" } });
      assert.equal(response.statusCode, 201, response.body);
      items.push(response.json<{ item: BudgetItem }>().item);
    }
    const assignments: { budgetItemId: string; type: "credit" | "debit"; amount: string; date: string }[] = [
      { budgetItemId: items[0].id, type: "debit", amount: "1100.00", date: "2020-01-01" },
      { budgetItemId: items[0].id, type: "credit", amount: "50.00", date: "2030-01-01" },
      { budgetItemId: items[1].id, type: "credit", amount: "1900.00", date: "2028-01-01" },
      { budgetItemId: items[1].id, type: "debit", amount: "100.00", date: "2028-01-01" },
      { budgetItemId: items[3].id, type: "debit", amount: "9999999999.99", date: "2020-01-01" },
      { budgetItemId: items[3].id, type: "debit", amount: "9999999999.99", date: "2030-01-01" },
      { budgetItemId: items[3].id, type: "credit", amount: "0.01", date: "2028-01-01" },
    ];
    const batch = await request({ method: "POST", url: "/api/transactions/bulk", payload: {
      transactions: assignments.map(({ type, amount, date }) => ({ type, amount, date, description: "" })),
    } });
    assert.equal(batch.statusCode, 201, batch.body);
    const transactions = batch.json<{ transactions: { id: string }[] }>().transactions;
    for (const [index, assignment] of assignments.entries()) {
      assert.equal((await request({ method: "PATCH", url: `/api/transactions/${transactions[index].id}`, payload: { budgetItemId: assignment.budgetItemId } })).statusCode, 200);
    }
    await request({ method: "POST", url: "/api/transactions", payload: { type: "debit", amount: "999.00", date: "2028-01-01", description: "Uncategorized" } });
    await pool.query(
      `INSERT INTO transactions (id, user_id, date, description, type, amount, budget_item_id)
       VALUES ($1, $2, '2028-01-01', 'Foreign assignment', 'debit', 7777.00, $3)`,
      [randomUUID(), accounts[1].id, items[0].id],
    );
    const response = await request({ method: "GET", url: `/api/monthly-budgets/${parent.id}` });
    assert.equal(response.statusCode, 200, response.body);
    const detail = response.json<NonNullable<Awaited<ReturnType<typeof budgetDetail>>>>();
    const amounts = new Map([...detail.incomeGroup.items, ...detail.spendingGroups.flatMap((group) => group.items)].map((item) => [item.name, item.actualAmount] as const));
    assert.deepEqual(amounts, new Map([["Expense", "1050.00"], ["Income", "1800.00"], ["Unused", "0.00"], ["Large", "19999999999.97"]]));
    await request({ method: "PATCH", url: `/api/transactions/${transactions[1].id}`, payload: { budgetItemId: items[1].id } });
    const updated = await budgetDetail(pool, accounts[0].id, parent.id);
    assert.ok(updated);
    assert.equal(updated.spendingGroups[0].items.find((item) => item.name === "Expense")?.actualAmount, "1100.00");
    assert.equal(updated.incomeGroup.items.find((item) => item.name === "Income")?.actualAmount, "1850.00");
  });
  await t.test("copy crosses year boundary, creates new IDs, and copies no assignments", async () => {
    const incomeResponse = await request({ method: "POST", url: `/api/monthly-budgets/${source.id}/income-group/items`, payload: { name: "Salary", amount: "2000.00" } });
    assert.equal(incomeResponse.statusCode, 201, incomeResponse.body);
    const income = incomeResponse.json<{ item: BudgetItem }>().item;
    const response = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 1, copyFromBudgetId: source.id } });
    assert.equal(response.statusCode, 201, response.body);
    const target = response.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    const detail = await budgetDetail(pool, accounts[0].id, target.id);
    assert.ok(detail);
    assert.equal(detail.spendingGroups.length, 2);
    assert.ok(detail.spendingGroups.every((entry) => entry.monthlyBudgetId === target.id && entry.id !== group.id && entry.name === "Mixed"));
    const copied = detail.spendingGroups.flatMap((entry) => entry.items);
    assert.equal(copied.length, 1);
    assert.notEqual(copied[0].id, item.id);
    assert.equal(copied[0].amount, "123.45");
    assert.equal(copied[0].actualAmount, "0.00");
    assert.equal(detail.incomeGroup.items.length, 1);
    assert.notEqual(detail.incomeGroup.items[0].id, income.id);
    assert.deepEqual(detail.incomeGroup.items[0], { ...income, id: detail.incomeGroup.items[0].id, monthlyBudgetId: target.id, actualAmount: "0.00" });
    const assigned = await request({ method: "GET", url: `/api/transactions?budgetId=${target.id}&limit=50` });
    assert.deepEqual(assigned.json(), { transactions: [], nextCursor: null });
    assert.equal((await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 1, copyFromBudgetId: source.id } })).statusCode, 409);
    assert.equal((await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 2, copyFromBudgetId: source.id } })).statusCode, 400);
    assert.equal((await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 1, copyFromBudgetId: source.id } }, accounts[1].cookie)).statusCode, 404);
    assert.equal((await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 2, copyFromBudgetId: randomUUID() } })).statusCode, 404);
  });
  await t.test("an item-copy failure rolls back the new budget and groups", async () => {
    const created = await request({ method: "POST", url: "/api/monthly-budgets", payload: { year: 2027, month: 5 } });
    const parent = created.json<{ monthlyBudget: MonthlyBudget }>().monthlyBudget;
    const groupResponse = await request({ method: "POST", url: `/api/monthly-budgets/${parent.id}/spending-groups`, payload: { name: "Source" } });
    const child = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
    await request({ method: "POST", url: `/api/spending-groups/${child.id}/items`, payload: { name: "Item", amount: "0.00" } });
    const client = await pool.connect();
    const original = client.query.bind(client);
    const queryMock = t.mock.method(client, "query", async (sql: string, values?: unknown[]) => {
      if (sql.includes("INSERT INTO budget_items")) throw new Error("Injected item copy failure");
      return original(sql, values);
    });
    const connectMock = t.mock.method(pool, "connect", async () => client);
    try {
      await assert.rejects(copyBudget(pool, accounts[0].id, { year: 2027, month: 6 }, parent.id), /Injected item copy failure/);
    } finally {
      queryMock.mock.restore();
      connectMock.mock.restore();
    }
    assert.equal((await pool.query(
      "SELECT id FROM monthly_budgets WHERE user_id = $1 AND year = 2027 AND month = 6", [accounts[0].id],
    )).rowCount, 0);
    assert.ok(await budgetDetail(pool, accounts[0].id, parent.id));
  });
});

test("monthly budget hierarchy", async (t) => {
  const { pool, app, origin, accounts, request } = await setupResourceTests(t);
  const cookies = accounts.map((account) => account.cookie);
  const createBudget = (year: number, month: number, cookie = cookies[0]) =>
    request({ method: "POST", url: "/api/monthly-budgets", payload: { year, month } }, cookie);
  const createGroup = (id: string, name = " Housing ", cookie = cookies[0]) =>
    request({ method: "POST", url: `/api/monthly-budgets/${id}/spending-groups`, payload: { name } }, cookie);
  const createItem = (id: string, amount = "0.00", cookie = cookies[0]) =>
    request({ method: "POST", url: `/api/spending-groups/${id}/items`,
      payload: { name: " Rent ", amount } }, cookie);
  let budget: MonthlyBudget;
  let group: SpendingGroup;
  let item: BudgetItem;

  await t.test("all budget endpoints require authentication before validation", async () => {
    for (const options of [
      { method: "GET", url: "/api/monthly-budgets" },
      { method: "POST", url: "/api/monthly-budgets", payload: {} },
      { method: "DELETE", url: "/api/monthly-budgets/invalid" },
      { method: "GET", url: "/api/monthly-budgets/invalid/spending-groups" },
      { method: "POST", url: "/api/monthly-budgets/invalid/spending-groups", payload: {} },
      { method: "GET", url: "/api/monthly-budgets/invalid" },
      { method: "GET", url: "/api/monthly-budgets/invalid/income-group" },
      { method: "POST", url: "/api/monthly-budgets/invalid/income-group/items", payload: {} },
      { method: "PATCH", url: "/api/budget-items/invalid", payload: {} },
      { method: "DELETE", url: "/api/spending-groups/invalid" },
      { method: "GET", url: "/api/spending-groups/invalid/items" },
      { method: "POST", url: "/api/spending-groups/invalid/items", payload: {} },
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
    assert.deepEqual((await request({ method: "GET", url: `/api/monthly-budgets/${budget.id}/spending-groups` })).json(), { spendingGroups: [] });
    const groupResponse = await createGroup(budget.id);
    assert.equal(groupResponse.statusCode, 201, groupResponse.body);
    group = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
    assert.deepEqual(groupResponse.json(), { spendingGroup: { id: group.id, monthlyBudgetId: budget.id, name: "Housing" } });
    assert.deepEqual((await request({ method: "GET", url: `/api/spending-groups/${group.id}/items` })).json(), { items: [] });
    const itemResponse = await createItem(group.id);
    assert.equal(itemResponse.statusCode, 201, itemResponse.body);
    item = itemResponse.json<{ item: BudgetItem }>().item;
    assert.deepEqual(itemResponse.json(), { item: { id: item.id, monthlyBudgetId: budget.id, spendingGroupId: group.id, name: "Rent", amount: "0.00" } });
    const max = await request({ method: "POST", url: `/api/spending-groups/${group.id}/items`,
      payload: { name: " Salary ", amount: "9999999999.99" } });
    assert.equal(max.statusCode, 201, max.body);
    assert.equal(max.json<{ item: BudgetItem }>().item.amount, "9999999999.99");
    const duplicateName = await createItem(group.id);
    assert.equal(duplicateName.statusCode, 409, duplicateName.body);
    const duplicateGroup = await createGroup(budget.id);
    assert.equal(duplicateGroup.statusCode, 201, duplicateGroup.body);
    const groups = (await request({ method: "GET", url: `/api/monthly-budgets/${budget.id}/spending-groups` })).json<{ spendingGroups: SpendingGroup[] }>().spendingGroups;
    assert.deepEqual(groups.map((value) => value.id), groups.map((value) => value.id).sort());
    const items = (await request({ method: "GET", url: `/api/spending-groups/${group.id}/items` })).json<{ items: BudgetItem[] }>().items;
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
    const child = groupResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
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
      assert.deepEqual(response.json(), { error: "Spending group not found" });
      assert.equal((await pool.query("SELECT id FROM budget_items WHERE spending_group_id = $1", [child.id])).rowCount, 0);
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
      assert.equal((await request({ method: "POST", url: `/api/monthly-budgets/${budget.id}/spending-groups`, payload })).statusCode, 400);
    }
    const valid = { name: "Rent", amount: "0.00" };
    for (const payload of [
      {}, { ...valid, name: " \t " }, { ...valid, type: "refund" },
      { ...valid, groupId: group.id },
      ...["-1.00", "1.001", "1.0", "01.00", "1e2", "10000000000.00", 1.25].map((amount) => ({ ...valid, amount })),
      { name: "Rent", type: "debit" }, { type: "debit", amount: "0.00" },
    ]) {
      const response = await request({ method: "POST", url: `/api/spending-groups/${group.id}/items`, payload });
      assert.equal(response.statusCode, 400, response.body);
    }
    for (const url of ["/api/monthly-budgets/invalid", "/api/spending-groups/invalid", "/api/budget-items/invalid"]) {
      assert.equal((await request({ method: "DELETE", url })).statusCode, 400);
    }
    const zeroTransaction = await request({ method: "POST", url: "/api/transactions",
      payload: { date: "2026-12-05", description: "", type: "debit", amount: "0.00" } });
    assert.equal(zeroTransaction.statusCode, 400, zeroTransaction.body);
  });

  await t.test("cross-user parents and resources are indistinguishable from missing ones", async () => {
    for (const [foreign, missing, method, payload, message] of [
      [`/api/monthly-budgets/${budget.id}/spending-groups`, `/api/monthly-budgets/${randomUUID()}/spending-groups`, "GET", undefined, "Monthly budget not found"],
      [`/api/monthly-budgets/${budget.id}/spending-groups`, `/api/monthly-budgets/${randomUUID()}/spending-groups`, "POST", { name: "Other" }, "Monthly budget not found"],
      [`/api/spending-groups/${group.id}/items`, `/api/spending-groups/${randomUUID()}/items`, "GET", undefined, "Spending group not found"],
      [`/api/spending-groups/${group.id}/items`, `/api/spending-groups/${randomUUID()}/items`, "POST", { name: "Other", amount: "1.00" }, "Spending group not found"],
      [`/api/monthly-budgets/${budget.id}`, `/api/monthly-budgets/${randomUUID()}`, "DELETE", undefined, "Monthly budget not found"],
      [`/api/spending-groups/${group.id}`, `/api/spending-groups/${randomUUID()}`, "DELETE", undefined, "Spending group not found"],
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
        { method: "POST", url: `/api/monthly-budgets/${budget.id}/spending-groups`, payload: { name: "Other" } },
        { method: "POST", url: `/api/spending-groups/${group.id}/items`, payload: { name: "Other", amount: "1.00" } },
        { method: "DELETE", url: `/api/monthly-budgets/${budget.id}` },
        { method: "DELETE", url: `/api/spending-groups/${group.id}` },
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
      `/api/monthly-budgets/${budget.id}/spending-groups`,
      `/api/spending-groups/${group.id}/items`,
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
    const sibling = siblingResponse.json<{ spendingGroup: SpendingGroup }>().spendingGroup;
    const siblingItemResponse = await request({ method: "POST", url: `/api/spending-groups/${sibling.id}/items`,
      payload: { name: "Sibling item", amount: "0.00" } });
    assert.equal(siblingItemResponse.statusCode, 201, siblingItemResponse.body);
    const siblingItem = siblingItemResponse.json<{ item: BudgetItem }>().item;
    const deletedItem = await request({ method: "DELETE", url: `/api/budget-items/${item.id}` });
    assert.equal(deletedItem.statusCode, 204);
    assert.equal(deletedItem.body, "");
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [item.id])).rowCount, 0);
    assert.equal((await request({ method: "DELETE", url: `/api/budget-items/${item.id}` })).statusCode, 404);
    const deletedGroup = await request({ method: "DELETE", url: `/api/spending-groups/${group.id}` });
    assert.equal(deletedGroup.statusCode, 204);
    assert.equal(deletedGroup.body, "");
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE spending_group_id = $1", [group.id])).rowCount, 0);
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [siblingItem.id])).rowCount, 1);
    assert.equal((await request({ method: "DELETE", url: `/api/spending-groups/${group.id}` })).statusCode, 404);
    const deletedBudget = await request({ method: "DELETE", url: `/api/monthly-budgets/${budget.id}` });
    assert.equal(deletedBudget.statusCode, 204);
    assert.equal(deletedBudget.body, "");
    assert.equal(deletedBudget.headers["cache-control"], "no-store");
    assert.equal((await pool.query("SELECT id FROM spending_groups WHERE monthly_budget_id = $1", [budget.id])).rowCount, 0);
    assert.equal((await pool.query("SELECT id FROM budget_items WHERE id = $1", [siblingItem.id])).rowCount, 0);
    assert.equal((await request({ method: "DELETE", url: `/api/monthly-budgets/${budget.id}` })).statusCode, 404);
    assert.ok((await request({ method: "GET", url: "/api/monthly-budgets" })).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets.length > 0);
    assert.equal((await request({ method: "GET", url: "/api/transactions" })).json<{ transactions: unknown[] }>().transactions.length, 1);
    assert.equal((await request({ method: "GET", url: "/api/monthly-budgets" }, cookies[1])).json<{ monthlyBudgets: MonthlyBudget[] }>().monthlyBudgets.length, 1);
  });
});
