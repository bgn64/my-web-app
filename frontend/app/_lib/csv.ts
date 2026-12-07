import Papa from "papaparse";
import type { TransactionInput } from "./api";
import { cents, decimal, normalizeAmount } from "./money";

export type DateFormat = "iso" | "mdy" | "dmy";
export interface CsvRow { readonly record: number; readonly cells: readonly string[]; readonly errors: readonly string[] }
export interface ParsedCsv {
  readonly headers: readonly string[]; readonly rows: readonly CsvRow[];
  readonly errors: readonly string[]; readonly delimiter: string;
}
export interface Mapping {
  readonly date: number; readonly description: number;
  readonly mode: "signed" | "separate"; readonly amount: number; readonly debit: number; readonly credit: number;
  readonly reverse: boolean; readonly dateFormat: DateFormat;
}
export interface PreparedImport {
  readonly transactions: readonly TransactionInput[]; readonly records: readonly number[];
  readonly skippedRecords: readonly { readonly record: number; readonly errors: readonly string[] }[];
  readonly errors: readonly string[]; readonly bytes: number;
}
export const MAX_IMPORT_BYTES = 1024 * 1024;

export function parseCsv(text: string, delimiter = ""): ParsedCsv {
  let headers: string[] = [];
  const rows: CsvRow[] = [];
  const errors: string[] = [];
  let record = 0;
  let detected = delimiter;
  Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    delimiter, delimitersToGuess: [",", ";", "\t"], skipEmptyLines: "greedy",
    step(result, parser) {
      record++;
      detected = result.meta.delimiter;
      if (record === 1) {
        headers = result.data.map((header) => header.trim());
        for (const error of result.errors) errors.push(`Header: ${error.message}`);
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
  if (!headers.length || !rows.length) errors.push("Select a CSV with a header and at least one transaction.");
  return { headers, rows, errors, delimiter: detected };
}

export function normalizeDate(value: string, format: DateFormat) {
  const input = value.trim();
  let year: number, month: number, day: number;
  if (format === "iso") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) throw new Error("Date must use YYYY-MM-DD.");
    [year, month, day] = input.split("-").map(Number);
  } else {
    if (!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(input)) throw new Error(`Date must use ${format === "mdy" ? "MM/DD/YYYY" : "DD/MM/YYYY"}.`);
    const parts = input.split("/").map(Number);
    year = parts[2]; month = parts[format === "mdy" ? 0 : 1]; day = parts[format === "mdy" ? 1 : 0];
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) {
    throw new Error("Date is not a valid calendar date.");
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function serializeImport(transactions: readonly TransactionInput[]) {
  return JSON.stringify({ transactions });
}

export function prepareImport(csv: ParsedCsv, mapping: Mapping): PreparedImport {
  const errors = [...csv.errors];
  const transactions: TransactionInput[] = [];
  const records: number[] = [];
  const skippedRecords: { record: number; errors: readonly string[] }[] = [];
  const columns = [mapping.date, mapping.description, ...(mapping.mode === "signed" ? [mapping.amount] : [mapping.debit, mapping.credit])];
  if (columns.some((column) => !Number.isInteger(column) || column < 0 || column >= csv.headers.length)) {
    errors.push("Map all required columns.");
  } else if (new Set(columns).size !== columns.length) {
    errors.push("Each required value must use a different CSV column.");
  } else {
    for (const row of csv.rows) {
      if (row.errors.length) {
        skippedRecords.push({ record: row.record, errors: row.errors });
        continue;
      }
      try {
        if (row.cells.length !== csv.headers.length) throw new Error("Column count does not match the header.");
        const date = normalizeDate(row.cells[mapping.date], mapping.dateFormat);
        let amount: bigint;
        let type: TransactionInput["type"];
        if (mapping.mode === "signed") {
          const signed = cents(normalizeAmount(row.cells[mapping.amount], true));
          type = (signed > BigInt(0)) !== mapping.reverse ? "credit" : "debit";
          amount = signed < BigInt(0) ? -signed : signed;
        } else {
          const debit = row.cells[mapping.debit].trim() ? cents(normalizeAmount(row.cells[mapping.debit])) : BigInt(0);
          const credit = row.cells[mapping.credit].trim() ? cents(normalizeAmount(row.cells[mapping.credit])) : BigInt(0);
          if ((debit > BigInt(0)) === (credit > BigInt(0))) throw new Error("Exactly one debit or credit amount must be nonzero.");
          type = debit > BigInt(0) ? "debit" : "credit";
          amount = debit > BigInt(0) ? debit : credit;
        }
        if (amount === BigInt(0)) throw new Error("Transaction amount must be greater than zero.");
        transactions.push({ date, description: row.cells[mapping.description], type, amount: decimal(amount) });
        records.push(row.record);
      } catch (error) {
        skippedRecords.push({ record: row.record, errors: [error instanceof Error ? error.message : "Invalid transaction."] });
      }
    }
  }
  const bytes = new TextEncoder().encode(serializeImport(transactions)).byteLength;
  if (transactions.length === 0 && errors.length === 0) errors.push("There are no valid transactions to import.");
  if (transactions.length > 1000) errors.push("Import cannot exceed 1,000 transactions.");
  if (bytes > MAX_IMPORT_BYTES) errors.push("Serialized import exceeds the API's 1 MiB limit. Reduce the file before importing.");
  return { transactions, records, skippedRecords, errors, bytes };
}

export function suggestedMapping(headers: readonly string[]): Mapping {
  const find = (names: readonly string[]) => headers.findIndex((header) => names.includes(header.toLowerCase().trim()));
  return {
    date: find(["date", "transaction date", "posting date"]),
    description: find(["description", "memo", "payee"]),
    amount: find(["amount", "transaction amount"]),
    debit: find(["debit", "debit amount", "withdrawal"]),
    credit: find(["credit", "credit amount", "deposit"]),
    mode: "signed", reverse: false, dateFormat: "iso",
  };
}
