/**
 * Confirms finishing or discarding an active round, showing progress and close errors.
 * The scoring parent owns saving and the actual round-closing operation.
 */

import { useEffect, useRef } from "react";
import type { SyntheticEvent } from "react";

type RoundCloseDialogProps = {
	closing: "finish" | "discard";
	pending: boolean;
	error: string;
	players: {
		id: number;
		name: string;
		played: number;
		total: number;
	}[];
	onClose: () => void;
	onConfirm: () => void;
};

export function RoundCloseDialog({ closing, pending, error, players, onClose, onConfirm }: RoundCloseDialogProps)
{
	const dialog = useRef<HTMLDialogElement>(null);

	useEffect(() =>
	{
		const element = dialog.current;
		element?.showModal();
		return () => element?.close();
	}, []);

	function handleCancel(event: SyntheticEvent<HTMLDialogElement>)
	{
		event.preventDefault();

		if (!pending)
		{
			onClose();
		}
	}

	let confirmLabel = closing === "finish" ? "Finish round" : "Discard round";

	if (pending)
	{
		confirmLabel = "Please wait...";
	}

	const description = closing === "finish"
		? "Unscored holes will remain blank. Finished rounds cannot be edited."
		: "This active round and its scores will be permanently removed.";

	return (
		<dialog ref={dialog} className="dialog" aria-labelledby="confirm-title" onCancel={handleCancel}>
			<h2 id="confirm-title">{closing === "finish" ? "Finish this round?" : "Discard this round?"}</h2>
			<p>{description}</p>
			{closing === "finish" && (
				<ul className="round-finish-players">
					{players.map((player) => (
						<li key={player.id}>{player.name}: {player.played} of {player.total} holes scored</li>
					))}
				</ul>
			)}
			{error && <p className="error-message" role="alert">{error}</p>}
			<button className="button button-primary full-width" disabled={pending} onClick={onConfirm}>
				{confirmLabel}
			</button>
			<button className="button button-secondary full-width" disabled={pending} onClick={onClose}>
				Keep playing
			</button>
		</dialog>
	);
}
