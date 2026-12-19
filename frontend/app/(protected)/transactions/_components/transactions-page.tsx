"use client";

import { useEffect, useState } from "react";
import { errorMessage, getTransactionPage, type Transaction } from "../../../_lib/api";
import { cents, usd } from "../../../_lib/money";
import { CsvImport } from "./csv-import";
import { CsvImportHistory } from "./csv-import-history";
import { PlaidImport } from "./plaid-import";

export function TransactionsPage() {
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<"csv" | "plaid">("csv");
  const [busy, setBusy] = useState(false);
  const refresh = () => setRevision((value) => value + 1);
  return <>
    <header className="page-header"><div><h1>Transactions</h1><p className="muted">Bring your history together.</p></div></header>
    <div className="transactions-layout"><div className="transactions-main">
      <section className="panel">
        <div className="panel-heading"><h2>Import transactions</h2><p className="muted">Choose how to bring transactions in.</p></div>
        <div className="transaction-tabs mb-4" aria-label="Import method">
          <button aria-pressed={mode === "csv"} disabled={busy} onClick={() => setMode("csv")}>CSV</button>
          <button aria-pressed={mode === "plaid"} disabled={busy} onClick={() => setMode("plaid")}>Connect with Plaid</button>
        </div>
        {mode === "plaid" ? <PlaidImport imported={refresh} busy={busy} setBusy={setBusy} />
          : <CsvImport imported={refresh} busy={busy} />}
      </section>
      <TransactionList key={revision} />
    </div><CsvImportHistory revision={revision} /></div>
  </>;
}

function TransactionList() {
  const [transactions, setTransactions] = useState<readonly Transaction[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const page = await getTransactionPage(undefined, undefined, controller.signal);
        if (!controller.signal.aborted) { setTransactions(page.transactions); setCursor(page.nextCursor); setError(null); }
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [retry]);

  async function more() {
    if (pending || !cursor) return;
    setPending(true); setError(null);
    try {
      const page = await getTransactionPage(cursor);
      setTransactions((current) => {
        const unique = new Map((current ?? []).map((transaction) => [transaction.id, transaction]));
        for (const transaction of page.transactions) unique.set(transaction.id, transaction);
        return [...unique.values()];
      });
      setCursor(page.nextCursor);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }
  return <section className="panel">
    <div className="panel-heading"><h2>Transaction history</h2><p className="muted">Newest first. Imported transactions are uncategorized.</p></div>
    {transactions === null ? error ? <><p role="alert" className="error">{error}</p><button onClick={() => setRetry((value) => value + 1)}>Retry</button></> : <p role="status">Loading transactions...</p>
      : transactions.length === 0 ? <p className="muted">No transactions yet. Import a CSV or connect a bank with Plaid to get started.</p> : <div className="table-scroll"><table className="transaction-table"><thead><tr><th>Date</th><th>Description</th><th>Type</th><th className="amount">Amount</th></tr></thead><tbody>
        {transactions.map((transaction) => <tr key={transaction.id}><td>{transaction.date}</td><td>{transaction.description || <span className="muted">No description</span>}</td><td><span className={`type-label ${transaction.type}`}>{transaction.type === "credit" ? "Income" : "Expense"}</span></td><td className="amount">{usd(cents(transaction.amount))}</td></tr>)}
      </tbody></table></div>}
    {transactions !== null && error && <p role="alert" className="error mt-4">{error}</p>}
    {transactions !== null && cursor && <button className="load-more" disabled={pending} onClick={() => void more()}>{pending ? "Loading..." : error ? "Retry load more" : "Load more"}</button>}
  </section>;
}

