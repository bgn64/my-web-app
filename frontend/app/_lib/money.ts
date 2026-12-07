import type { BudgetDetail } from "./api";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);
const MAX = BigInt("999999999999");

export function cents(amount: string) {
  if (!/^-?(0|[1-9]\d*)\.\d{2}$/.test(amount)) throw new Error("Invalid decimal amount.");
  return BigInt(amount.replace(".", ""));
}

export function decimal(amount: bigint) {
  const absolute = amount < ZERO ? -amount : amount;
  return `${amount < ZERO ? "-" : ""}${absolute / HUNDRED}.${String(absolute % HUNDRED).padStart(2, "0")}`;
}

export function usd(amount: bigint) {
  const [whole, fraction] = decimal(amount < ZERO ? -amount : amount).split(".");
  return `${amount < ZERO ? "-" : ""}$${BigInt(whole).toLocaleString("en-US")}.${fraction}`;
}

export function normalizeAmount(input: string, allowNegative = false) {
  let value = input.trim();
  const parenthesized = /^\(.*\)$/.test(value);
  if (parenthesized) value = `-${value.slice(1, -1).trim()}`;
  value = value.replace(/^([+-]?)\$\s*/, "$1").replace(/^\+/, "");
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) {
    throw new Error("Enter a US decimal amount with at most two decimal places.");
  }
  const negative = value.startsWith("-");
  if (negative && !allowNegative) throw new Error("Amount cannot be negative.");
  value = value.replace(/^-/, "").replaceAll(",", "");
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * HUNDRED + BigInt(fraction.padEnd(2, "0"));
  if (amount > MAX) throw new Error("Amount cannot exceed $9,999,999,999.99.");
  return decimal(negative ? -amount : amount);
}

export function leftToBudget(budget: BudgetDetail) {
  const income = budget.incomeGroup.items.reduce((sum, item) => sum + cents(item.amount), ZERO);
  return budget.spendingGroups.reduce((sum, group) => group.items.reduce(
    (subtotal, item) => subtotal - cents(item.amount), sum,
  ), income);
}

export function shiftMonth(year: number, month: number, delta: number) {
  const index = (year - 1) * 12 + month - 1 + delta;
  if (index < 0 || index >= 9999 * 12) return null;
  return { year: Math.floor(index / 12) + 1, month: index % 12 + 1 };
}

export function monthLabel(year: number, month: number) {
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[month - 1]} ${year}`;
}
