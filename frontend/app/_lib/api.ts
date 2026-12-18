export type EntryType = "credit" | "debit";
export interface MonthlyBudget { readonly id: string; readonly year: number; readonly month: number }
export interface BudgetItem {
  readonly id: string; readonly monthlyBudgetId: string; readonly spendingGroupId: string | null;
  readonly name: string; readonly amount: string;
}
export interface BudgetItemDetail extends BudgetItem { readonly actualAmount: string }
export interface IncomeGroup { readonly monthlyBudgetId: string; readonly items: readonly BudgetItemDetail[] }
export interface SpendingGroup {
  readonly id: string; readonly monthlyBudgetId: string; readonly name: string;
  readonly items: readonly BudgetItemDetail[];
}
export interface BudgetDetail {
  readonly monthlyBudget: MonthlyBudget; readonly incomeGroup: IncomeGroup; readonly spendingGroups: readonly SpendingGroup[];
}
export interface TransactionInput {
  readonly date: string; readonly description: string; readonly type: EntryType; readonly amount: string;
}
export interface Transaction extends TransactionInput {
  readonly id: string; readonly budgetItemId: string | null;
}
export interface TransactionPage { readonly transactions: readonly Transaction[]; readonly nextCursor: string | null }
export interface MonthlyTransaction extends Transaction { readonly budgetItemName: string | null }
export interface MonthlyTransactionPage { readonly transactions: readonly MonthlyTransaction[]; readonly nextCursor: string | null }
export interface CsvImportSummary {
  readonly id: string; readonly fileName: string; readonly importedAt: string;
  readonly totalCount: number; readonly newCount: number; readonly duplicateCount: number; readonly skippedCount: number;
  readonly earliestDate: string; readonly latestDate: string;
}
export interface CsvImportPage { readonly imports: readonly CsvImportSummary[]; readonly nextCursor: string | null }
export interface BatchError { readonly index: number | null; readonly path: string; readonly message: string }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly errors: readonly BatchError[] = []) {
    super(message);
  }
}

export function request<T = void>(path: string, options?: RequestInit): Promise<T>;
export async function request(path: string, options: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`/api${path}`, {
    ...options, cache: "no-store",
    headers: { ...(options.body != null ? { "Content-Type": "application/json" } : {}), ...options.headers },
  });
  if (!response.ok) {
    if (response.status === 401) window.location.replace("/login");
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(`Request failed (${response.status}). Please try again.`, response.status);
    }
    const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error : `Request failed (${response.status}). Please try again.`;
    const errors: BatchError[] = [];
    if (typeof body === "object" && body !== null && "errors" in body && Array.isArray(body.errors)) {
      const entries: readonly unknown[] = body.errors;
      for (const error of entries) {
        if (typeof error === "object" && error !== null &&
          "index" in error && (error.index === null || (typeof error.index === "number" && Number.isInteger(error.index) && error.index >= 0)) &&
          "path" in error && typeof error.path === "string" &&
          "message" in error && typeof error.message === "string") {
          errors.push({ index: error.index, path: error.path, message: error.message });
        }
      }
    }
    throw new ApiError(message, response.status, errors);
  }
  return response.status === 204 ? undefined : response.json();
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "An unexpected error occurred. Please try again.";
}

export function getTransactionPage(cursor?: string, budgetId?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  if (budgetId) query.set("budgetId", budgetId);
  return request<TransactionPage>(`/transactions?${query}`, { signal });
}

export function getCsvImportPage(cursor?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  return request<CsvImportPage>(`/transactions/imports?${query}`, { signal });
}

export function getMonthlyTransactionPage(budgetId: string, status: "categorized" | "uncategorized", search: string, cursor?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "50", status, search });
  if (cursor) query.set("cursor", cursor);
  return request<MonthlyTransactionPage>(`/monthly-budgets/${budgetId}/transactions?${query}`, { signal });
}
