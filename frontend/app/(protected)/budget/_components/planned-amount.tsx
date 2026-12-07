"use client";

import { useState } from "react";
import { request, type BudgetItem } from "../../../_lib/api";
import { cents, normalizeAmount, usd } from "../../../_lib/money";
import { useInlineEditor } from "./use-inline-editor";

export function PlannedAmount({ item, saved }: { item: BudgetItem; saved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.amount);
  const editor = useInlineEditor(async () => {
    const amount = normalizeAmount(value);
    if (amount !== item.amount) {
      await request<{ item: BudgetItem }>(`/budget-items/${item.id}`, { method: "PATCH", body: JSON.stringify({ amount }) });
      saved();
    }
    setEditing(false);
  }, () => setEditing(false));
  if (!editing) return <button className="amount-button" aria-label={`Edit planned amount for ${item.name}: ${usd(cents(item.amount))}`} onClick={() => { setValue(item.amount); editor.reset(); setEditing(true); }}>{usd(cents(item.amount))}</button>;
  return <form className="inline-amount" onSubmit={editor.onSubmit} onBlur={editor.onBlur} onKeyDown={editor.onKeyDown} aria-busy={editor.pending}>
    <input autoFocus onFocus={(event) => event.target.select()} aria-label={`Planned amount for ${item.name}`} title="Enter or move focus away to save, Escape to cancel." inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} disabled={editor.pending} />
    {editor.error && <p role="alert" className="error">{editor.error}</p>}
  </form>;
}
