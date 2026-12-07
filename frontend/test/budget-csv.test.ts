import assert from "node:assert/strict";
import test from "node:test";
import { request, type BudgetDetail, type BudgetItemDetail } from "../app/_lib/api";
import { cents, leftToBudget, normalizeAmount, shiftMonth, usd } from "../app/_lib/money";
import { MAX_IMPORT_BYTES, normalizeDate, parseCsv, prepareImport, serializeImport, suggestedMapping, type Mapping } from "../app/_lib/csv";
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

test("CSV preserves quoted fields, multiline descriptions, BOM, delimiters, and positional duplicate headers", () => {
  const parsed = parseCsv('\uFEFFdate,description,amount,amount\r\n2026-12-01,"Hello,\nworld",-12.5,50\r\n\r\n');
  assert.deepEqual(parsed.headers, ["date", "description", "amount", "amount"]);
  assert.equal(parsed.rows[0].cells[1], "Hello,\nworld");
  const mapping = { ...suggestedMapping(parsed.headers), amount: 3 };
  const prepared = prepareImport(parsed, mapping);
  assert.deepEqual(prepared.errors, []);
  assert.equal(prepared.transactions[0].amount, "50.00");
  for (const delimiter of [";", "\t"]) {
    const csv = parseCsv(`date${delimiter}description${delimiter}amount\n2026-12-01${delimiter}Test${delimiter}-1.00`);
    assert.equal(csv.delimiter, delimiter);
    assert.deepEqual(prepareImport(csv, suggestedMapping(csv.headers)).errors, []);
  }
  assert.ok(parseCsv('date,description,amount\n2026-12-01,"unclosed,-1').rows[0].errors.length > 0);
});

test("date formats are explicit, preserve calendar days, and reject invalid dates", () => {
  assert.equal(normalizeDate("02/03/2026", "mdy"), "2026-02-03");
  assert.equal(normalizeDate("02/03/2026", "dmy"), "2026-03-02");
  assert.equal(normalizeDate("0001-01-01", "iso"), "0001-01-01");
  assert.equal(normalizeDate("2000-02-29", "iso"), "2000-02-29");
  for (const date of ["1900-02-29", "2026-02-30", "0000-01-01", "2026-13-01", "12/04/2026"]) assert.throws(() => normalizeDate(date, "iso"));
});

test("signed CSV supports reversal and rejects zero and malformed records beyond preview", () => {
  const csv = parseCsv("date,description,amount\n2026-12-01,Expense,-12.50\n2026-12-02,Income,25");
  const mapping = suggestedMapping(csv.headers);
  const prepared = prepareImport(csv, mapping);
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.transactions.map((row) => [row.type, row.amount]), [["debit", "12.50"], ["credit", "25.00"]]);
  assert.deepEqual(prepareImport(csv, { ...mapping, reverse: true }).transactions.map((row) => row.type), ["credit", "debit"]);
  const invalid = parseCsv(`date,description,amount\n${Array.from({ length: 6 }, () => "2026-12-01,ok,1").join("\n")}\n2026-12-01,zero,0`);
  const partial = prepareImport(invalid, mapping);
  assert.deepEqual(partial.errors, []);
  assert.equal(partial.transactions.length, 6);
  assert.deepEqual(partial.skippedRecords, [{ record: 8, errors: ["Transaction amount must be greater than zero."] }]);
  assert.ok(prepareImport(csv, { ...mapping, description: mapping.date }).errors.length);
});

test("separate debit and credit mapping requires exactly one nonzero positive amount", () => {
  const csv = parseCsv("date,description,debit,credit\n2026-12-01,Expense,12,\n2026-12-02,Income,0,25\n2026-12-03,both,1,2\n2026-12-04,neither,0,\n2026-12-05,negative,-1,");
  const mapping: Mapping = { ...suggestedMapping(csv.headers), mode: "separate" };
  const prepared = prepareImport(csv, mapping);
  assert.deepEqual(prepared.transactions.map((row) => row.type), ["debit", "credit"]);
  assert.deepEqual(prepared.records, [2, 3]);
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.skippedRecords.map((row) => row.record), [4, 5, 6]);
});

test("the entire import enforces 1,000 records and exact UTF-8 request byte limits", () => {
  const source = (count: number) => parseCsv(`date,description,amount\n${Array.from({ length: count }, () => "2026-12-01,Test,-1").join("\n")}`);
  const csv = source(1000);
  const mapping = suggestedMapping(csv.headers);
  assert.deepEqual(prepareImport(csv, mapping).errors, []);
  assert.ok(prepareImport(source(1001), mapping).errors.some((error) => error.includes("1,000")));
  const baseline = parseCsv("date,description,amount\n2026-12-01,,-1");
  const empty = prepareImport(baseline, mapping);
  const overhead = new TextEncoder().encode(serializeImport(empty.transactions)).byteLength;
  const sized = (length: number) => ({ ...baseline, rows: [{ record: 2, cells: ["2026-12-01", "a".repeat(length), "-1"], errors: [] }] });
  const boundary = prepareImport(sized(MAX_IMPORT_BYTES - overhead), mapping);
  assert.equal(boundary.bytes, MAX_IMPORT_BYTES);
  assert.deepEqual(boundary.errors, []);
  assert.ok(prepareImport(sized(MAX_IMPORT_BYTES - overhead + 1), mapping).errors.some((error) => error.includes("1 MiB")));
  const unicode = prepareImport({ ...baseline, rows: [{ record: 2, cells: ["2026-12-01", "\u00e9", "-1"], errors: [] }] }, mapping);
  assert.equal(unicode.bytes, overhead + 2);
});

test("CSV skips invalid dates, column counts, and parser errors while retaining source records for valid payloads", () => {
  const csv = parseCsv('date,description,amount\n2026-12-01,First,-1\n2026-02-30,Invalid date,2\n2026-12-02,Extra,3,unexpected\n2026-12-03,Last,4\n2026-12-04,"Unclosed,5');
  const prepared = prepareImport(csv, suggestedMapping(csv.headers));
  assert.deepEqual(prepared.errors, []);
  assert.deepEqual(prepared.records, [2, 5]);
  assert.deepEqual(prepared.skippedRecords.map((row) => row.record), [3, 4, 6]);
  assert.deepEqual(JSON.parse(serializeImport(prepared.transactions)), { transactions: [
    { date: "2026-12-01", description: "First", type: "debit", amount: "1.00" },
    { date: "2026-12-03", description: "Last", type: "credit", amount: "4.00" },
  ] });
});

test("CSV with no valid records or invalid mapping still blocks import", () => {
  const csv = parseCsv("date,description,amount\n2026-02-30,Invalid,1\n2026-12-01,Zero,0");
  const mapping = suggestedMapping(csv.headers);
  const prepared = prepareImport(csv, mapping);
  assert.equal(prepared.transactions.length, 0);
  assert.equal(prepared.skippedRecords.length, 2);
  assert.deepEqual(prepared.errors, ["There are no valid transactions to import."]);
  assert.deepEqual(prepareImport(csv, { ...mapping, date: -1 }).errors, ["Map all required columns."]);
});
