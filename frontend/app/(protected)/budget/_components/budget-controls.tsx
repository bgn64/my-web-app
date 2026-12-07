"use client";

import { useState } from "react";
import { request, errorMessage } from "../../../_lib/api";
import { Icon } from "../../../_components/icon";
import { focusCancelTarget, useInlineEditor } from "./use-inline-editor";

export function EditableName({ name, path, kind, heading = false, saved }: {
  name: string; path: string; kind: "budget item" | "spending group"; heading?: boolean; saved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const editor = useInlineEditor(async () => {
    const trimmed = value.trim();
    if (!trimmed) throw new Error("Name cannot be blank.");
    if (trimmed !== name) {
      await request(path, { method: "PATCH", body: JSON.stringify({ name: trimmed }) });
      saved();
    }
    setEditing(false);
  }, () => setEditing(false));
  if (!editing) {
    const button = <button className="name-button" aria-label={`Edit ${kind} name: ${name}`} onClick={() => { setValue(name); editor.reset(); setEditing(true); }}>{name}</button>;
    return heading ? <h2>{button}</h2> : button;
  }
  return <form className="inline-name" onSubmit={editor.onSubmit} onBlur={editor.onBlur} onKeyDown={editor.onKeyDown} aria-busy={editor.pending}>
    <input autoFocus onFocus={(event) => event.target.select()} aria-label={`Name for ${kind}: ${name}`} title="Enter or move focus away to save, Escape to cancel." value={value} onChange={(event) => setValue(event.target.value)} disabled={editor.pending} />
    {editor.error && <p role="alert" className="error">{editor.error}</p>}
  </form>;
}

export function DeleteBudgetResource({ name, path, group = false, deleted }: {
  name: string; path: string; group?: boolean; deleted: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    if (pending || !window.confirm(`Delete ${group ? "spending group" : "budget item"} "${name}"${group ? " and all its items" : ""}? This cannot be undone. Assigned transactions will remain but become uncategorized.`)) return;
    setPending(true);
    setError(null);
    try {
      await request(path, { method: "DELETE" });
      deleted();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }
  return <>
    <button className="delete-button" aria-label={`Delete ${group ? "spending group" : "budget item"}: ${name}`} title={`Delete ${name}`} disabled={pending} onPointerDown={focusCancelTarget} onClick={() => void remove()}><Icon name="trash" /></button>
    {error && <p role="alert" className="error control-error">{error}</p>}
  </>;
}
