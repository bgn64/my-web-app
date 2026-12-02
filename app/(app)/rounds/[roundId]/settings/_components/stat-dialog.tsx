/** Coordinates route UI using shared resource models and application adapters. */

"use client";

import { useRef, useState } from "react";
import type { FormEvent, RefObject, SyntheticEvent } from "react";
import type { StatKind } from "../../../../../../shared/rounds/types";
import { isStatKind, isStatName } from "../../../../../../shared/rounds/golf-stats";
import { useRoundDialog } from "../../_components/use-round-dialog";

type StatDialogProps = {
	playerName: string;
	statName?: string;
	triggerRef: RefObject<HTMLButtonElement | null>;
	fallbackFocusRef: RefObject<HTMLButtonElement | null>;
	onApply: (name: string, kind: StatKind) => void;
	onClose: () => void;
};

export function StatDialog({
	playerName,
	statName,
	triggerRef,
	fallbackFocusRef,
	onApply,
	onClose,
}: StatDialogProps)
{
	const [name, setName] = useState("");
	const [kind, setKind] = useState("");
	const [error, setError] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const cancel = useRef<HTMLButtonElement>(null);
	const isRemoving = statName !== undefined;
	const dialog = useRoundDialog(triggerRef, isRemoving ? cancel : input, fallbackFocusRef);
	const title = isRemoving ? "Remove Stat?" : "Add Stat";

	function handleCancel(event: SyntheticEvent<HTMLDialogElement>)
	{
		event.preventDefault();
		onClose();
	}

	function handleSubmit(event: FormEvent<HTMLFormElement>)
	{
		event.preventDefault();

		if (isRemoving)
		{
			onApply("", "numeric");
			return;
		}

		if (!isStatName(name))
		{
			setError("Enter a stat name between 1 and 80 characters.");
			input.current?.focus();
			return;
		}

		if (!isStatKind(kind))
		{
			setError("Choose Numerical or Yes / No.");
			return;
		}

		onApply(name.trim(), kind);
	}

	return (
		<dialog
			ref={dialog}
			className={`dialog score-editor player-dialog${isRemoving ? " player-remove-dialog" : ""}`}
			aria-labelledby="stat-dialog-title"
			onCancel={handleCancel}
		>
			<form onSubmit={handleSubmit}>
				<h2 id="stat-dialog-title">{title}</h2>
				<p>For {playerName}</p>
				{isRemoving ? (
					<p>
						Remove <strong>{statName}</strong>?
						Its values for every hole will be permanently deleted when you save round settings.
					</p>
				) : (
					<>
						<div className="player-name-field">
							<label htmlFor="stat-name">Stat Name</label>
							<input
								ref={input}
								id="stat-name"
								value={name}
								autoComplete="off"
								aria-describedby={error ? "stat-dialog-error" : undefined}
								onChange={(event) => setName(event.target.value)}
							/>
						</div>
						<fieldset className="stat-kind-options">
							<legend>Stat Type</legend>
							<label>
								<input
									type="radio"
									name="stat-kind"
									value="numeric"
									checked={kind === "numeric"}
									onChange={() => setKind("numeric")}
								/>
								Numerical (0&ndash;99)
							</label>
							<label>
								<input
									type="radio"
									name="stat-kind"
									value="boolean"
									checked={kind === "boolean"}
									onChange={() => setKind("boolean")}
								/>
								Yes / No
							</label>
						</fieldset>
					</>
				)}
				{error && <p id="stat-dialog-error" className="error-message" role="alert">{error}</p>}
				<button type="submit" className={`button full-width ${isRemoving ? "button-danger" : "button-primary"}`}>
					{isRemoving ? "Remove Stat" : "Add Stat"}
				</button>
				<button ref={cancel} type="button" className="button full-width" onClick={onClose}>
					Cancel
				</button>
			</form>
		</dialog>
	);
}
