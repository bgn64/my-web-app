"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, createAccount, errorMessage, getAccounts, request, type CsvImportSummary, type FinancialAccount, type Transaction } from "../../../_lib/api";
import { parseCsv, prepareImport, serializeImport, type ParsedCsv } from "../../../_lib/csv";
import { cents, usd } from "../../../_lib/money";

export function CsvImport({ imported, busy }: {
  imported: () => void; busy: boolean;
}) {
  const [accounts, setAccounts] = useState<readonly FinancialAccount[] | null>(null);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [destination, setDestination] = useState("");
  const [newAccountName, setNewAccountName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [accountsRetry, setAccountsRetry] = useState(0);
  const [csv, setCsv] = useState<ParsedCsv | null>(null);
  const [fileName, setFileName] = useState("");
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [checked, setChecked] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const prepared = useMemo(() => csv ? prepareImport(csv) : null, [csv]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await getAccounts(controller.signal);
        if (!controller.signal.aborted) {
          setAccounts(result.accounts.filter((account) => account.source === "manual"));
          setAccountsError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setAccountsError(errorMessage(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [accountsRetry]);

  const manualAccounts = accounts ?? [];
  const accountId = manualAccounts.find((account) => account.id === destination)?.id ?? manualAccounts[0]?.id ?? "";
  const disabled = pending || busy || reading;

  async function createManualAccount(event: FormEvent) {
    event.preventDefault();
    if (disabled || creating) return;
    if (!newAccountName.trim()) { setCreateError("Enter an account name."); return; }
    setCreating(true); setCreateError(null);
    try {
      const result = await createAccount(newAccountName.trim());
      setAccounts((current) => [...(current ?? []), result.account]);
      setDestination(result.account.id);
      setNewAccountName("");
    } catch (error) {
      setCreateError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  async function select(file?: File) {
    const current = ++generation.current;
    setCsv(null); setError(null); setSuccess(null); setUncertain(false); setChecked(false);
    if (!file) { setFileName(""); return; }
    setReading(true); setFileName(file.name);
    try {
      const contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (current !== generation.current) return;
      setCsv(parseCsv(contents));
    } catch (error) {
      if (current === generation.current) setError(`Unable to read UTF-8 CSV: ${errorMessage(error)}`);
    } finally {
      if (current === generation.current) setReading(false);
    }
  }

  async function upload() {
    if (disabled || !prepared || !accountId || prepared.errors.length || (uncertain && !checked)) return;
    setPending(true); setError(null);
    try {
      const result = await request<{ import: CsvImportSummary; transactions: Transaction[] }>("/transactions/imports", {
        method: "POST", body: serializeImport(fileName, prepared.skippedRecords.length, prepared.transactions, accountId),
      });
      const { newCount, duplicateCount, skippedCount } = result.import;
      setSuccess(`Imported ${newCount} new transactions. Skipped ${duplicateCount} duplicate${duplicateCount === 1 ? "" : "s"}.${skippedCount ? ` Skipped ${skippedCount} record${skippedCount === 1 ? "" : "s"} with issues.` : ""}`);
      setCsv(null); setUncertain(false); setChecked(false);
      if (input.current) input.current.value = "";
      imported();
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        const indexed = error.errors.map((issue) => `${issue.index === null ? "Import" : `Record ${prepared.records[issue.index] ?? issue.index + 2}`}: ${issue.message}`);
        setError(indexed.length ? `${error.message}: ${indexed.join("; ")}` : error.message);
      } else {
        setUncertain(true); setChecked(false);
        setError(`Import outcome is uncertain: ${errorMessage(error)} Check the transaction and import lists before retrying; the server may have saved the batch.`);
      }
    } finally {
      setPending(false);
    }
  }
  const creditTotal = prepared?.transactions.filter((row) => row.type === "credit").reduce((sum, row) => sum + cents(row.amount), BigInt(0)) ?? BigInt(0);
  const debitTotal = prepared?.transactions.filter((row) => row.type === "debit").reduce((sum, row) => sum + cents(row.amount), BigInt(0)) ?? BigInt(0);

  return <div>
    <p className="muted mb-4">Choose a CSV with Date, No., Description, Debit, and Credit columns, then review before importing. Up to 1,000 rows and a 1 MiB request.</p>
    {accountsError ? <div className="mt-4">
      <p role="alert" className="error">{accountsError}</p>
      <button disabled={disabled} onClick={() => setAccountsRetry((value) => value + 1)}>Retry accounts</button>
    </div> : accounts === null ? <p role="status" className="mt-4">Loading accounts...</p>
      : manualAccounts.length === 0 ? <div className="notice mt-4">
        <p>Create a manual account to import CSV transactions into.</p>
        <form className="plaid-account-form mt-2" onSubmit={(event) => void createManualAccount(event)}>
          <input aria-label="New account name" placeholder="Account name" maxLength={200} value={newAccountName} disabled={disabled || creating} onChange={(event) => setNewAccountName(event.target.value)} />
          <button className="primary" type="submit" disabled={disabled || creating || !newAccountName.trim()}>{creating ? "Creating..." : "Create account"}</button>
        </form>
        {createError && <p role="alert" className="error mt-2">{createError}</p>}
      </div>
      : <label className="plaid-destination">Destination account
        <select value={accountId} disabled={disabled} onChange={(event) => setDestination(event.target.value)}>
          {manualAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </label>}
    <label className="flex flex-col gap-2">CSV file<input ref={input} type="file" accept=".csv,text/csv" disabled={disabled || !accountId} onChange={(event) => void select(event.target.files?.[0])} /></label>
    {reading && <p role="status" className="mt-4">Reading CSV...</p>}
    {csv && <fieldset disabled={disabled}>
      <p className="muted mt-4">{fileName}</p>
      {prepared && <>
        {prepared.errors.length > 0 && <div role="alert" className="error"><p>Resolve {prepared.errors.length} issue{prepared.errors.length === 1 ? "" : "s"} before importing:</p><ul className="validation-errors">{prepared.errors.map((issue, index) => <li key={index}>{issue}</li>)}</ul></div>}
        {prepared.skippedRecords.length > 0 && <div role="status" className="notice"><p>{prepared.skippedRecords.length} record{prepared.skippedRecords.length === 1 ? "" : "s"} with issues will be skipped:</p><ul className="validation-errors">{prepared.skippedRecords.map((row) => <li key={row.record}>Record {row.record}: {row.errors.join("; ")}</li>)}</ul></div>}
        <p className="muted mb-3">{prepared.transactions.length} valid transactions | Income {usd(creditTotal)} | Expenses {usd(debitTotal)}</p>
        {prepared.transactions.length > 0 && <div className="table-scroll"><table className="transaction-table"><caption className="text-left muted mb-2">Preview: first {Math.min(5, prepared.transactions.length)} normalized transactions</caption><thead><tr><th>Record</th><th>Date</th><th>Description</th><th>Type</th><th className="amount">Amount</th></tr></thead><tbody>{prepared.transactions.slice(0, 5).map((row, index) => <tr key={prepared.records[index]}><td>{prepared.records[index]}</td><td>{row.date}</td><td>{row.description}</td><td>{row.type}</td><td className="amount">{usd(cents(row.amount))}</td></tr>)}</tbody></table></div>}
        <div className="import-actions"><button className="primary" disabled={disabled || !accountId || prepared.errors.length > 0 || (uncertain && !checked)} onClick={() => void upload()}>{pending ? "Importing..." : `Import ${prepared.transactions.length} transactions`}</button><p className="muted">Previously imported CSV rows in this account are skipped as duplicates. Identical rows within one file are both kept. Valid records are imported together; records with issues are skipped.</p></div>
      </>}
    </fieldset>}
    {uncertain && <div className="notice mt-4"><label className="flex gap-2 items-start"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} disabled={disabled} />I checked the transaction and import lists and want to retry this import.</label><button className="mt-2" disabled={disabled} onClick={imported}>Refresh transaction list</button></div>}
    {error && <p role="alert" className="error mt-4">{error}</p>}
    {success && <p role="status" className="mt-4">{success}</p>}
  </div>;
}

