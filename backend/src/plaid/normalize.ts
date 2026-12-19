import type { PlaidTransactionData } from "./client.js";

export interface NormalizedTransaction {
  readonly date: string;
  readonly description: string;
  readonly type: "credit" | "debit";
  readonly amount: string;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_AMOUNT = 999999999999n;

export function isValidCalendarDate(value: string) {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

export function convertAmount(amount: number): { type: "credit" | "debit"; amount: string } | null {
  if (!Number.isFinite(amount)) return null;
  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const cents = Math.round(absolute * 100);
  if (!Number.isSafeInteger(cents) || BigInt(cents) > MAX_AMOUNT) return null;
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  const value = `${whole}.${fraction}`;
  if (value === "0.00") return null;
  return { type: negative ? "credit" : "debit", amount: value };
}

export function normalizeTransaction(
  transaction: PlaidTransactionData,
): { ok: true; value: NormalizedTransaction } | { ok: false; reason: string } {
  if (transaction.pending) return { ok: false, reason: "pending" };
  if (!isValidCalendarDate(transaction.date)) return { ok: false, reason: "invalid date" };
  const converted = convertAmount(transaction.amount);
  if (!converted) return { ok: false, reason: "invalid amount" };
  return {
    ok: true,
    value: {
      date: transaction.date,
      description: transaction.merchantName?.trim() || transaction.name,
      type: converted.type,
      amount: converted.amount,
    },
  };
}
