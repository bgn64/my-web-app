"use client";

import { useCallback, useEffect, useState } from "react";
import { usePlaidLink } from "react-plaid-link";
import {
  createPlaidLinkToken,
  disconnectPlaidConnection,
  errorMessage,
  exchangePlaidPublicToken,
  getPlaidConnections,
  syncPlaidConnection,
  type PlaidConnection,
} from "../../../_lib/api";

export function PlaidImport({ imported, busy, setBusy }: {
  imported: () => void; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const [connections, setConnections] = useState<readonly PlaidConnection[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const data = await getPlaidConnections(controller.signal);
        if (!controller.signal.aborted) { setConnections(data.connections); setLoadError(null); }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(errorMessage(error));
      }
    }
    void load();
    return () => controller.abort();
  }, [retry]);

  const onSuccess = useCallback((publicToken: string | null) => {
    if (!publicToken) { setError("Plaid did not return a public token."); return; }
    void (async () => {
      setBusy(true); setError(null); setStatus(null);
      try {
        const result = await exchangePlaidPublicToken(publicToken);
        const inserted = result.sync?.inserted ?? 0;
        setStatus(`Connected ${result.connection.institutionName ?? "your bank"}. Imported ${inserted} transaction${inserted === 1 ? "" : "s"}.${result.warning ? ` ${result.warning}` : ""}`);
        imported();
      } catch (error) {
        setError(errorMessage(error));
      } finally {
        setLinkToken(null); setBusy(false); setRetry((value) => value + 1);
      }
    })();
  }, [imported, setBusy]);

  const onExit = useCallback((error: { display_message?: string | null; error_message?: string } | null) => {
    if (error) setError(error.display_message || error.error_message || "Plaid Link closed with an error.");
    setLinkToken(null);
  }, []);

  const { open, ready, error: linkError } = usePlaidLink({ token: linkToken, onSuccess, onExit });

  useEffect(() => {
    if (linkToken && ready) open();
  }, [linkToken, ready, open]);

  async function startLink() {
    if (busy) return;
    setBusy(true); setError(null); setStatus(null);
    try {
      const token = await createPlaidLinkToken();
      setLinkToken(token.linkToken);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function sync(connection: PlaidConnection) {
    if (busy) return;
    setBusy(true); setError(null); setStatus(null);
    try {
      const result = await syncPlaidConnection(connection.id);
      const summary = result.sync;
      setStatus(`Synced ${connection.institutionName ?? "bank"}: ${summary.inserted} new, ${summary.updated} updated, ${summary.removed} removed, ${summary.skipped} skipped.`);
      if (summary.warnings.length) setError(summary.warnings.join(" "));
      imported();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false); setRetry((value) => value + 1);
    }
  }

  async function disconnect(connection: PlaidConnection) {
    if (busy) return;
    const name = connection.institutionName ?? "this bank";
    if (!window.confirm(`Disconnect ${name}? Its Plaid accounts and Plaid-imported transactions will be deleted. CSV and manual transactions are not affected.`)) return;
    setBusy(true); setError(null); setStatus(null);
    try {
      await disconnectPlaidConnection(connection.id);
      setStatus(`Disconnected ${name}.`);
      imported();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false); setRetry((value) => value + 1);
    }
  }

  return <div>
    <p className="muted mb-4">Connect your bank through Plaid to import posted USD transactions. Pending transactions are imported after they post.</p>
    <button className="primary" disabled={busy || !!linkToken} onClick={() => void startLink()}>{linkToken ? "Opening Plaid Link..." : busy ? "Working..." : "Connect with Plaid"}</button>
    {linkError && <p role="alert" className="error mt-4">Unable to load Plaid Link.</p>}
    {status && <p role="status" className="mt-4">{status}</p>}
    {error && <p role="alert" className="error mt-4">{error}</p>}
    {connections === null ? loadError
      ? <><p role="alert" className="error mt-4">{loadError}</p><button disabled={busy} onClick={() => setRetry((value) => value + 1)}>Retry connections</button></>
      : <p role="status" className="mt-4">Loading Plaid connections...</p>
      : connections.length === 0
        ? <p className="muted mt-4">No Plaid connections yet.</p>
        : <ul className="plaid-connection-list mt-4">
          {connections.map((connection) => <li key={connection.id} className="plaid-connection">
            <div className="plaid-connection-heading">
              <strong>{connection.institutionName ?? "Connected bank"}</strong>
              <time dateTime={connection.lastSyncedAt ?? undefined}>{connection.lastSyncedAt ? `Last synced ${new Date(connection.lastSyncedAt).toLocaleString()}` : "Not synced yet"}</time>
            </div>
            <p className="muted">{connection.accounts.length ? connection.accounts.map((account) => account.name).join(", ") : "No USD accounts found."}</p>
            {connection.lastError && <p className="error" role="status">{connection.lastError}</p>}
            <div className="plaid-connection-actions">
              <button disabled={busy} onClick={() => void sync(connection)}>{busy ? "Working..." : "Sync now"}</button>
              <button disabled={busy} onClick={() => void disconnect(connection)}>Disconnect</button>
            </div>
          </li>)}
        </ul>}
  </div>;
}


