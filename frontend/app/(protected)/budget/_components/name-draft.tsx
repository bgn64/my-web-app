"use client";

import { useState } from "react";
import { focusCancelTarget, useInlineEditor } from "./use-inline-editor";

export function NameDraft({ item = false, submit, cancel }: {
  item?: boolean; submit: (name: string) => Promise<void>; cancel: () => void;
}) {
  const [name, setName] = useState("");
  const editor = useInlineEditor(async (leaving) => {
    const trimmed = name.trim();
    if (!trimmed) {
      if (leaving) { cancel(); return; }
      throw new Error("Enter a name.");
    }
    await submit(trimmed);
  }, cancel);

  return <form className="draft-form" onSubmit={editor.onSubmit} onBlur={editor.onBlur} onKeyDown={editor.onKeyDown} aria-busy={editor.pending}>
    <input autoFocus aria-label={item ? "New item name" : "New group name"} title="Enter or move focus away to add, Escape to cancel." placeholder={item ? "Item name" : "Group name"} value={name} onChange={(event) => setName(event.target.value)} disabled={editor.pending} />
    <button className="primary" disabled={editor.pending} type="submit">{editor.pending ? "Adding..." : "Add"}</button>
    <button disabled={editor.pending} type="button" onPointerDown={focusCancelTarget} onClick={editor.cancel}>Cancel</button>
    {editor.error && <p className="error" role="alert">{editor.error}</p>}
  </form>;
}
