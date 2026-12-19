import Papa from "papaparse";
import type { TransactionInput } from "./api";
import { cents, decimal, normalizeAmount } from "./money";

export interface CsvRow { readonly record: number; readonly cells: readonly string[]; readonly errors: readonly string[] }
export interface ParsedCsv {
  readonly headers: readonly string[]; readonly rows: readonly CsvRow[];
  readonly errors: readonly string[];
}
export interface PreparedImport {
  readonly transactions: readonly TransactionInput[]; readonly records: readonly number[];
  readonly skippedRecords: readonly { readonly record: number; readonly errors: readonly string[] }[];
  readonly errors: readonly string[]; readonly bytes: number;
}
export const MAX_IMPORT_BYTES = 1024 * 1024;
const HEADERS = ["Date", "No.", "Description", "Debit", "Credit"];

export function parseCsv(text: string): ParsedCsv {
  let headers: string[] = [];
  const rows: CsvRow[] = [];
  const errors: string[] = [];
  let record = 0;
  Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    delimiter: ",", skipEmptyLines: "greedy",
    step(result, parser) {
      record++;
      if (record === 1) {
        headers = result.data;
        for (const error of result.errors) errors.push(`Header: ${error.message}`);
        if (headers.length !== HEADERS.length || headers.some((header, index) => header !== HEADERS[index])) {
          errors.push("Unsupported CSV. Expected columns: Date, No., Description, Debit, Credit.");
          parser.abort();
        }
        return;
      }
      if (rows.length === 1000) {
        errors.push("CSV exceeds 1,000 transactions. Split the source file before importing.");
        parser.abort();
        return;
      }
      rows.push({ record, cells: result.data, errors: result.errors.map((error) => error.message) });
    },
  });
  if ((!headers.length || !rows.length) && !errors.length) errors.push("Select a CSV with a header and at least one transaction.");
  return { headers, rows, errors };
}

export function normalizeDate(value: string) {
  const input = value.trim();
  if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(input)) throw new Error("Date must use MM/DD/YYYY.");
  const [month, day, year] = input.split("/").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) {
    throw new Error("Date is not a valid calendar date.");
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function serializeImport(fileName: string, skippedCount: number, transactions: readonly TransactionInput[], accountId = "") {
  return JSON.stringify({ accountId, fileName, skippedCount, transactions });
}

export function prepareImport(csv: ParsedCsv): PreparedImport {
  const errors = [...csv.errors];
  const transactions: TransactionInput[] = [];
  const records: number[] = [];
  const skippedRecords: { record: number; errors: readonly string[] }[] = [];
  if (!errors.length) {
    for (const row of csv.rows) {
      if (row.errors.length) {
        skippedRecords.push({ record: row.record, errors: row.errors });
        continue;
      }
      try {
        if (row.cells.length !== csv.headers.length) throw new Error("Column count does not match the header.");
        const date = normalizeDate(row.cells[0]);
        const debit = row.cells[3].trim() ? cents(normalizeAmount(row.cells[3], true)) : BigInt(0);
        const credit = row.cells[4].trim() ? cents(normalizeAmount(row.cells[4], true)) : BigInt(0);
        if ((debit !== BigInt(0)) === (credit !== BigInt(0))) throw new Error("Exactly one debit or credit amount must be nonzero.");
        const type = debit > BigInt(0) || credit < BigInt(0) ? "debit" : "credit";
        const amount = debit !== BigInt(0) ? debit : credit;
        transactions.push({ date, description: row.cells[2], type, amount: decimal(amount < BigInt(0) ? -amount : amount) });
        records.push(row.record);
      } catch (error) {
        skippedRecords.push({ record: row.record, errors: [error instanceof Error ? error.message : "Invalid transaction."] });
      }
    }
  }
  const bytes = new TextEncoder().encode(serializeImport("import.csv", skippedRecords.length, transactions)).byteLength;
  if (transactions.length === 0 && errors.length === 0) errors.push("There are no valid transactions to import.");
  if (transactions.length > 1000) errors.push("Import cannot exceed 1,000 transactions.");
  if (bytes > MAX_IMPORT_BYTES) errors.push("Serialized import exceeds the API's 1 MiB limit. Reduce the file before importing.");
  return { transactions, records, skippedRecords, errors, bytes };
}


