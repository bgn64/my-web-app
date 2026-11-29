/** Shares modal lifecycle, scroll locking, initial focus, and focus restoration across round dialogs. */

"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

export function useRoundDialog(
	triggerRef: RefObject<HTMLButtonElement | null>,
	initialFocusRef: RefObject<HTMLElement | null>,
	fallbackFocusRef?: RefObject<HTMLElement | null>,
)
{
	const dialog = useRef<HTMLDialogElement>(null);

	useEffect(() =>
	{
		const element = dialog.current;
		const trigger = triggerRef.current;
		const fallback = fallbackFocusRef?.current;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		element?.showModal();
		initialFocusRef.current?.focus({ preventScroll: true });

		return () =>
		{
			element?.close();
			document.body.style.overflow = previousOverflow;
			const target = trigger?.isConnected ? trigger : fallback;
			target?.focus({ preventScroll: true });
		};
	}, [triggerRef, initialFocusRef, fallbackFocusRef]);

	return dialog;
}
