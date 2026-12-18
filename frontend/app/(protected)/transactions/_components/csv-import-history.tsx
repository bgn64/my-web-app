"use client";

import { useEffect, useState } from "react";
import { errorMessage, getCsvImportPage, type CsvImportSummary } from "../../../_lib/api";

function dateRange(summary: CsvImportSummary) {
  return summary.earliestDate === summary.latestDate
    ? summary.earliestDate
    : `${summary.earliestDate} to ${summary.latestDate}`;
}

export function CsvImportHistory({ revision }: { revision: number }) {
  return <section className="panel csv-import-history" aria-label="CSV import history">
    <div className="panel-heading"><h2>CSV imports</h2><p className="muted">Most recent first.</p></div>
    <CsvImportList key={revision} />
  </section>;
}

function CsvImportList() {
  const [imports, setImports] = useState<readonly CsvImportSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const page = await getCsvImportPage(undefined, controller.signal);
        if (!controller.signal.aborted) { setImports(page.imports); setCursor(page.nextCursor); setError(null); }
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [retry]);

  async function more() {
    if (pending || !cursor) return;
    setPending(true);
    setError(null);
    try {
      const page = await getCsvImportPage(cursor);
      setImports((current) => {
        const unique = new Map((current ?? []).map((entry) => [entry.id, entry]));
        for (const entry of page.imports) unique.set(entry.id, entry);
        return [...unique.values()];
      });
      setCursor(page.nextCursor);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return <div className="csv-import-scroll">
    {imports === null ? error
      ? <><p role="alert" className="error">{error}</p><button onClick={() => setRetry((value) => value + 1)}>Retry</button></>
      : <p role="status">Loading imports...</p>
      : imports.length === 0 ? <p className="muted">No CSV imports yet.</p>
        : <ul className="csv-import-list">
          {imports.map((entry) => <li className="csv-import-row" key={entry.id}>
            <div className="csv-import-title">
              <strong title={entry.fileName}>{entry.fileName}</strong>
              <time dateTime={entry.importedAt}>{new Date(entry.importedAt).toLocaleString()}</time>
            </div>
            <p className="muted">{entry.totalCount} valid · {entry.newCount} new · {entry.duplicateCount} duplicate{entry.duplicateCount === 1 ? "" : "s"} · {entry.skippedCount} skipped</p>
            <p className="muted">{dateRange(entry)}</p>
          </li>)}
        </ul>}
    {imports !== null && error && <p role="alert" className="error mt-4">{error}</p>}
    {imports !== null && cursor && <button className="load-more" disabled={pending} onClick={() => void more()}>{pending ? "Loading..." : error ? "Retry load more" : "Load more"}</button>}
  </div>;
}
