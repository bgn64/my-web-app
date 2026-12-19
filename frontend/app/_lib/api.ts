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
  readonly id: string; readonly accountId: string; readonly source: "manual" | "csv" | "plaid"; readonly budgetItemId: string | null;
}
export interface FinancialAccount {
  readonly id: string; readonly name: string; readonly source: "manual" | "plaid"; readonly currency: "USD";
}
export interface PlaidConnection {
  readonly id: string; readonly institutionId: string | null; readonly institutionName: string | null;
  readonly lastSyncedAt: string | null; readonly nextDueAt: string; readonly lastError: string | null;
  readonly createdAt: string; readonly accounts: readonly FinancialAccount[];
}
export interface PlaidSyncSummary {
  readonly inserted: number; readonly updated: number; readonly removed: number; readonly skipped: number;
  readonly warnings: readonly string[];
}
export interface PlaidExchangeResult {
  readonly connection: PlaidConnection; readonly accounts: readonly FinancialAccount[];
  readonly sync: PlaidSyncSummary | null; readonly warning: string | null;
}
export interface TransactionPage { readonly transactions: readonly Transaction[]; readonly nextCursor: string | null }
export interface MonthlyTransaction extends Transaction { readonly budgetItemName: string | null }
export interface MonthlyTransactionPage { readonly transactions: readonly MonthlyTransaction[]; readonly nextCursor: string | null }
export interface CsvImportSummary {
  readonly id: string; readonly accountId: string; readonly fileName: string; readonly importedAt: string;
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

export function getTransactionPage(cursor?: string, budgetId?: string, signal?: AbortSignal, accountId?: string) {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("cursor", cursor);
  if (budgetId) query.set("budgetId", budgetId);
  if (accountId) query.set("accountId", accountId);
  return request<TransactionPage>(`/transactions?${query}`, { signal });
}

export function getAccounts(signal?: AbortSignal) {
  return request<{ accounts: FinancialAccount[] }>("/accounts", { signal });
}

export function createAccount(name: string) {
  return request<{ account: FinancialAccount }>("/accounts", { method: "POST", body: JSON.stringify({ name }) });
}

export function deleteAccount(id: string) {
  return request(`/accounts/${id}`, { method: "DELETE" });
}

export function getPlaidConnections(signal?: AbortSignal) {
  return request<{ connections: PlaidConnection[] }>("/plaid/connections", { signal });
}

export function createPlaidLinkToken() {
  return request<{ linkToken: string; expiration: string }>("/plaid/link-token", { method: "POST" });
}

export function exchangePlaidPublicToken(publicToken: string) {
  return request<PlaidExchangeResult>("/plaid/exchange", { method: "POST", body: JSON.stringify({ publicToken }) });
}

export function syncPlaidConnection(id: string) {
  return request<{ connection: PlaidConnection; sync: PlaidSyncSummary }>(`/plaid/connections/${id}/sync`, { method: "POST" });
}

export function disconnectPlaidConnection(id: string) {
  return request(`/plaid/connections/${id}`, { method: "DELETE" });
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
