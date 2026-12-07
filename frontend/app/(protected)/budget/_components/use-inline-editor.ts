"use client";

import { useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { errorMessage } from "../../../_lib/api";

export function focusCancelTarget(event: PointerEvent<HTMLButtonElement>) {
  if (event.button !== 0) return;
  const button = event.currentTarget;
  // Pointer activation cancels; merely tabbing to Delete should still save.
  button.dataset.cancelEditor = "true";
  button.focus();
  delete button.dataset.cancelEditor;
}

export function useInlineEditor(save: (leaving: boolean) => Promise<void>, cancel: () => void) {
  const busy = useRef(false);
  const finished = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function commit(leaving: boolean) {
    if (busy.current || finished.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await save(leaving);
      finished.current = true;
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function discard() {
    if (busy.current || finished.current) return;
    finished.current = true;
    cancel();
  }

  return {
    pending, error,
    reset() { finished.current = false; setError(null); },
    cancel: discard,
    onSubmit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void commit(false); },
    onBlur(event: FocusEvent<HTMLFormElement>) {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      const target = event.relatedTarget;
      if (target instanceof Element && target.closest("[data-cancel-editor]")) discard();
      else void commit(true);
    },
    onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
      if (event.key === "Escape") { event.preventDefault(); discard(); }
    },
  };
}
