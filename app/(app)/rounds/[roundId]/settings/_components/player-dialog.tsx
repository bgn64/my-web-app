/**
 * Presents guest-name entry or removal confirmation without saving to the server.
 * The settings parent owns draft changes and final persistence.
 */

"use client";

import { useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, RefObject, SyntheticEvent } from "react";
import { useRoundDialog } from "../../_components/use-round-dialog";

type PlayerDialogProps = {
	playerName?: string;
	isRemoving?: boolean;
	triggerRef: RefObject<HTMLButtonElement | null>;
	fallbackFocusRef: RefObject<HTMLButtonElement | null>;
	onApply: (name: string) => void;
	onClose: () => void;
};

export function PlayerDialog({
	playerName,
	isRemoving = false,
	triggerRef,
	fallbackFocusRef,
	onApply,
	onClose,
}: PlayerDialogProps)
{
	const [name, setName] = useState("");
	const [validationError, setValidationError] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const cancelButton = useRef<HTMLButtonElement>(null);
	const dialog = useRoundDialog(triggerRef, isRemoving ? cancelButton : input, fallbackFocusRef);
	const title = isRemoving ? "Remove Player?" : "Add Player";
	const saveLabel = isRemoving ? "Remove Player" : "Add Player";

	function handleCancel(event: SyntheticEvent<HTMLDialogElement>)
	{
		event.preventDefault();

		onClose();
	}

	function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>)
	{
		if (event.key === "Escape")
		{
			handleCancel(event);
		}
	}

	function handleSubmit(event: FormEvent<HTMLFormElement>)
	{
		event.preventDefault();

		const trimmedName = name.trim();

		if (!isRemoving && (Array.from(trimmedName).length < 1 || Array.from(trimmedName).length > 80))
		{
			setValidationError("Enter a player name between 1 and 80 characters.");
			input.current?.focus();
			return;
		}

		setValidationError("");
		onApply(trimmedName);
	}

	return (
		<dialog
			ref={dialog}
			className={`dialog score-editor player-dialog${isRemoving ? " player-remove-dialog" : ""}`}
			aria-labelledby="player-dialog-title"
			onCancel={handleCancel}
			onKeyDown={handleKeyDown}
		>
			<form onSubmit={handleSubmit}>
				<h2 id="player-dialog-title">{title}</h2>
				{isRemoving ? (
					<p>
						Remove <strong>{playerName}</strong> from the round?
						Their scores will be permanently deleted when you save round settings.
					</p>
				) : (
					<div className="player-name-field">
						<label htmlFor="player-name">Player Name</label>
						<input
							ref={input}
							id="player-name"
							name="playerName"
							value={name}
							autoComplete="off"
							aria-describedby={validationError ? "player-dialog-error" : undefined}
							aria-invalid={!!validationError}
							onChange={(event) => setName(event.target.value)}
						/>
					</div>
				)}
				{validationError && <p id="player-dialog-error" className="error-message" role="alert">{validationError}</p>}
				<button
					type="submit"
					className={`button full-width ${isRemoving ? "button-danger" : "button-primary"}`}
				>
					{saveLabel}
				</button>
				<button
					ref={cancelButton}
					type="button"
					className="button full-width"
					onClick={onClose}
				>
					Cancel
				</button>
			</form>
		</dialog>
	);
}
