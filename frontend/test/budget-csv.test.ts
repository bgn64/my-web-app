import assert from "node:assert/strict";
import test from "node:test";
import { request, type BudgetDetail, type BudgetItemDetail } from "../app/_lib/api";
import { cents, leftToBudget, normalizeAmount, shiftMonth, usd } from "../app/_lib/money";
import { MAX_IMPORT_BYTES, normalizeDate, parseCsv, prepareImport, serializeImport } from "../app/_lib/csv";
import { initialCategoryIndex, matchCategory, matchingCategoryGroups, resolveCategory } from "../app/(protected)/budget/_components/category-match";

test("category matching filters suggestions and identifies unique exact names", () => {
  const items = [{ name: "Rent" }, { name: "Car rental" }, { name: "Salary" }];
  assert.deepEqual(matchCategory(items, " RENT "), { suggestions: items.slice(0, 2), exact: [items[0]] });
  assert.deepEqual(matchCategory(items, "missing"), { suggestions: [], exact: [] });
  assert.equal(matchCategory([{ name: "Rent" }, { name: "rent" }], "RENT").exact.length, 2);
  assert.equal(initialCategoryIndex(items, ""), 0);
  assert.equal(initialCategoryIndex(items, "rent"), 0);
  assert.equal(initialCategoryIndex(items, "missing"), -1);
});

test("category suggestions retain group order and omit groups without matches", () => {
  const groups = [
    { name: "Income", items: [{ name: "Salary" }, { name: "Rental income" }] },
    { name: "Housing", items: [{ name: "Rent" }, { name: "Utilities" }] },
    { name: "Empty", items: [] },
  ];
  assert.deepEqual(matchingCategoryGroups(groups, "rent"), [
    { name: "Income", items: [groups[0].items[1]] },
    { name: "Housing", items: [groups[1].items[0]] },
  ]);
  assert.deepEqual(matchingCategoryGroups(groups, "missing"), []);
});

test("category editing preserves assignments for empty and invalid input", () => {
  assert.deepEqual(resolveCategory("", [], "rent", "Rent", undefined), { kind: "invalid" });
  assert.deepEqual(resolveCategory("", [], null, null, undefined), { kind: "unchanged" });
  assert.deepEqual(resolveCategory("missing", [], "rent", "Rent", undefined), { kind: "invalid" });
  assert.deepEqual(resolveCategory("rent", [{ id: "rent" }], null, null, undefined), { kind: "assignment", budgetItemId: "rent" });
  assert.deepEqual(resolveCategory("ren", [], null, null, "rent"), { kind: "assignment", budgetItemId: "rent" });
  assert.deepEqual(resolveCategory("Rent", [], "other-month", "Rent", undefined), { kind: "unchanged" });
});

test("deletion omits a body content type and accepts an empty 204 response", async (t) => {
  t.mock.method(globalThis, "fetch", async (_input: string | URL | Request, options?: RequestInit) => {
    assert.equal(new Headers(options?.headers).has("Content-Type"), false);
    return new Response(null, { status: 204 });
  });
  assert.equal(await request("/budget-items/item", { method: "DELETE" }), undefined);
});

test("exact budget totals and remaining use server-supplied signed actuals", () => {
  const expense: BudgetItemDetail = { id: "expense", monthlyBudgetId: "b", spendingGroupId: "g", name: "Rent", amount: "1000.00", actualAmount: "1050.00" };
  const income: BudgetItemDetail = { id: "income", monthlyBudgetId: "b", spendingGroupId: null, name: "Salary", amount: "2000.00", actualAmount: "1800.00" };
  const budget: BudgetDetail = { monthlyBudget: { id: "b", year: 2026, month: 12 }, incomeGroup: { monthlyBudgetId: "b", items: [income] }, spendingGroups: [{ id: "g", monthlyBudgetId: "b", name: "Spending", items: [expense] }] };
  assert.equal(usd(leftToBudget(budget)), "$1,000.00");
  assert.equal(usd(cents(expense.amount) - cents(expense.actualAmount)), "-$50.00");
  assert.equal(usd(cents(expense.amount) - cents("-20.00")), "$1,020.00");
  assert.equal(usd(cents("19999999999.97")), "$19,999,999,999.97");
  const many: BudgetDetail = { ...budget, spendingGroups: [], incomeGroup: { monthlyBudgetId: "b", items: Array.from({ length: 10000 }, () => ({ ...income, amount: "9999999999.99" })) } };
  assert.equal(usd(leftToBudget(many)), "$99,999,999,999,900.00");
  assert.equal(leftToBudget({ ...budget, incomeGroup: { monthlyBudgetId: "b", items: [] } }), BigInt(-100000));
});

test("inline amounts normalize exactly and reject invalid or excessive precision", () => {
  assert.equal(normalizeAmount("$1,234.5"), "1234.50");
  assert.equal(normalizeAmount("0000"), "0.00");
  assert.equal(normalizeAmount("($12.50)", true), "-12.50");
  assert.equal(normalizeAmount("+$12.50", true), "12.50");
  assert.equal(normalizeAmount("9999999999.99"), "9999999999.99");
  for (const input of ["-1", "1,23.00", "1.234", "1e2", "", "10000000000.00"]) assert.throws(() => normalizeAmount(input));
});

test("month navigation respects year boundaries and API limits", () => {
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2027, 1, -1), { year: 2026, month: 12 });
  assert.equal(shiftMonth(1, 1, -1), null);
  assert.equal(shiftMonth(9999, 12, 1), null);
});

const csvHeader = "Date,No.,Description,Debit,Credit";

test("CSV accepts the fixed quoted header, BOM, and multiline descriptions", () => {
  const parsed = parseCsv('\uFEFF"Date","No.","Description","Debit","Credit"\r\n12/01/2026,123,"Hello,\nworld",12.5,\r\n12/02/2026,,Income,0,50\r\n\r\n');
  const prepared = prepareImport(parsed);
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.transactions, [
    { date: "2026-12-01", description: "Hello,\nworld", type: "debit", amount: "12.50" },
    { date: "2026-12-02", description: "Income", type: "credit", amount: "50.00" },
  ]);
  assert.deepEqual(prepared.records, [2, 3]);
});

test("CSV rejects unsupported headers and delimiters without preparing transactions", () => {
  for (const header of [
    "date,No.,Description,Debit,Credit",
    "Date,No.,Description,Credit,Debit",
    "Date,No.,Description,Debit",
    "Date,No.,Description,Debit,Credit,Extra",
    "Date, No.,Description,Debit,Credit",
    "Date;No.;Description;Debit;Credit",
    "Date\tNo.\tDescription\tDebit\tCredit",
  ]) {
    const prepared = prepareImport(parseCsv(`${header}\n12/01/2026,,Test,1,`));
    assert.ok(prepared.errors.some((error) => error.includes("Unsupported CSV")));
    assert.deepEqual(prepared.transactions, []);
  }
});

test("MM/DD/YYYY dates preserve calendar days and reject invalid dates", () => {
  assert.equal(normalizeDate("02/03/2026"), "2026-02-03");
  assert.equal(normalizeDate("1/1/0001"), "0001-01-01");
  assert.equal(normalizeDate("02/29/2000"), "2000-02-29");
  for (const date of ["02/29/1900", "02/30/2026", "01/01/0000", "13/01/2026", "2026-12-04"]) assert.throws(() => normalizeDate(date));
});

test("negative debit and credit amounts reverse the transaction type", () => {
  const csv = parseCsv(`${csvHeader}\n12/01/2026,,Debit,-12.50,\n12/02/2026,,Credit,,-25\n12/03/2026,,Parenthesized debit,"($1,234.50)",0\n12/04/2026,,Both,-1,2\n12/05/2026,,Negative zero,-0.00,`);
  const prepared = prepareImport(csv);
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.transactions, [
    { date: "2026-12-01", description: "Debit", type: "credit", amount: "12.50" },
    { date: "2026-12-02", description: "Credit", type: "debit", amount: "25.00" },
    { date: "2026-12-03", description: "Parenthesized debit", type: "credit", amount: "1234.50" },
  ]);
  assert.deepEqual(prepared.records, [2, 3, 4]);
  assert.deepEqual(prepared.skippedRecords.map((row) => row.record), [5, 6]);
});

test("CSV skips invalid amounts, dates, column counts, and parser errors", () => {
  const csv = parseCsv(`${csvHeader}\n12/01/2026,,First,1,\n12/02/2026,,Income,,4\n02/30/2026,,Invalid date,2,\n12/03/2026,,both,1,2\n12/04/2026,,neither,0,\n12/05/2026,,invalid credit,,1.234\n12/06/2026,,Extra,3,,unexpected\n12/07/2026,,"Unclosed,5,`);
  const prepared = prepareImport(csv);
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.records, [2, 3]);
  assert.deepEqual(prepared.skippedRecords.map((row) => row.record), [4, 5, 6, 7, 8, 9]);
  assert.deepEqual(prepared.skippedRecords[3].errors, ["Enter a US decimal amount with at most two decimal places."]);
  assert.deepEqual(JSON.parse(serializeImport("bank.csv", prepared.skippedRecords.length, prepared.transactions, "account-id")), {
    accountId: "account-id", fileName: "bank.csv", skippedCount: 6, transactions: [
      { date: "2026-12-01", description: "First", type: "debit", amount: "1.00" },
      { date: "2026-12-02", description: "Income", type: "credit", amount: "4.00" },
    ],
  });
});

test("the entire import enforces 1,000 records and exact UTF-8 request byte limits", () => {
  const source = (count: number) => parseCsv(`${csvHeader}\n${Array.from({ length: count }, () => "12/01/2026,,Test,1,").join("\n")}`);
  assert.deepEqual(prepareImport(source(1000)).errors, []);
  assert.ok(prepareImport(source(1001)).errors.some((error) => error.includes("1,000")));
  const baseline = parseCsv(`${csvHeader}\n12/01/2026,,,1,`);
  const empty = prepareImport(baseline);
  const overhead = new TextEncoder().encode(serializeImport("import.csv", 0, empty.transactions)).byteLength;
  const sized = (length: number) => ({ ...baseline, rows: [{ record: 2, cells: ["12/01/2026", "", "a".repeat(length), "1", ""], errors: [] }] });
  const boundary = prepareImport(sized(MAX_IMPORT_BYTES - overhead));
  assert.equal(boundary.bytes, MAX_IMPORT_BYTES);
  assert.deepEqual(boundary.errors, []);
  assert.ok(prepareImport(sized(MAX_IMPORT_BYTES - overhead + 1)).errors.some((error) => error.includes("1 MiB")));
  const unicode = prepareImport({ ...baseline, rows: [{ record: 2, cells: ["12/01/2026", "", "\u00e9", "1", ""], errors: [] }] });
  assert.equal(unicode.bytes, overhead + 2);
});

test("CSV with no valid records still blocks import", () => {
  const prepared = prepareImport(parseCsv(`${csvHeader}\n02/30/2026,,Invalid,1,\n12/01/2026,,Zero,0,`));
  assert.equal(prepared.transactions.length, 0);
  assert.equal(prepared.skippedRecords.length, 2);
  assert.deepEqual(prepared.errors, ["There are no valid transactions to import."]);
});

