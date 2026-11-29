/**
 * Manages local guest additions and removals, discard warnings, and a single atomic settings save.
 * Returns to the selected scoring hole after saving; player names are not editable.
 */

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveRoundSettings } from "../../../../../_features/rounds/actions";
import type { GuestPlayerSettings, RoundPlayer } from "../../../../../_features/rounds/types";
import { PlayerIdentity } from "../../_components/player-identity";
import { PlayerDialog } from "./player-dialog";

type SettingsPlayer = Pick<RoundPlayer, "id" | "name" | "isOwner">;
type DraftPlayer = Omit<SettingsPlayer, "id"> & {
	id: number | string;
};
type PlayerEditor = {
	operation: "add";
} | {
	operation: "remove";
	player: DraftPlayer;
};
type RoundSettingsProps = {
	roundId: number;
	players: SettingsPlayer[];
	returnHole: number;
};

function guestSettings(players: DraftPlayer[]): GuestPlayerSettings[]
{
	return players.filter((player) => !player.isOwner).map((player) => ({
		id: typeof player.id === "number" ? player.id : null,
		name: player.name,
	}));
}

function useUnsavedSettingsWarning(hasChanges: boolean, pending: boolean, onDiscard: () => void)
{
	useEffect(() =>
	{
		const currentUrl = window.location.href;
		const currentState = window.history.state;
		const navigation = "navigation" in window && window.navigation instanceof EventTarget ? window.navigation : null;
		let hasApprovedTraversal = false;

		function canLeave()
		{
			if (pending)
			{
				return false;
			}

			if (!hasChanges)
			{
				return true;
			}

			if (!window.confirm("Discard your unsaved round settings?"))
			{
				return false;
			}

			onDiscard();
			return true;
		}

		function handleClick(event: MouseEvent)
		{
			if (event.defaultPrevented || !(event.target instanceof Element) || !event.target.closest("a[href]"))
			{
				return;
			}

			if (!canLeave())
			{
				event.preventDefault();
				event.stopPropagation();
			}
		}

		function handleBeforeUnload(event: BeforeUnloadEvent)
		{
			if (hasChanges || pending)
			{
				event.preventDefault();
			}
		}

		function handleHistoryNavigation(event: PopStateEvent)
		{
			if (hasApprovedTraversal)
			{
				hasApprovedTraversal = false;
				return;
			}

			if (!canLeave())
			{
				event.stopImmediatePropagation();
				window.history.pushState(currentState, "", currentUrl);
			}
		}

		function handleNavigation(event: Event)
		{
			if (!event.cancelable || !("navigationType" in event) || event.navigationType !== "traverse")
			{
				return;
			}

			if (canLeave())
			{
				hasApprovedTraversal = true;
			}
			else
			{
				event.preventDefault();
			}
		}

		document.addEventListener("click", handleClick, true);
		window.addEventListener("beforeunload", handleBeforeUnload);
		window.addEventListener("popstate", handleHistoryNavigation, true);
		navigation?.addEventListener("navigate", handleNavigation);

		return () =>
		{
			document.removeEventListener("click", handleClick, true);
			window.removeEventListener("beforeunload", handleBeforeUnload);
			window.removeEventListener("popstate", handleHistoryNavigation, true);
			navigation?.removeEventListener("navigate", handleNavigation);
		};
	}, [hasChanges, pending, onDiscard]);
}

export function RoundSettings({ roundId, players, returnHole }: RoundSettingsProps)
{
	const [draft, setDraft] = useState<DraftPlayer[]>(players);
	const [editor, setEditor] = useState<PlayerEditor | null>(null);
	const [pending, setPending] = useState(false);
	const [isSaved, setIsSaved] = useState(false);
	const [isNavigating, startNavigation] = useTransition();
	const [error, setError] = useState("");
	const inFlight = useRef(false);
	const nextPlayerId = useRef(1);
	const trigger = useRef<HTMLButtonElement>(null);
	const saveButton = useRef<HTMLButtonElement>(null);
	const focusAfterDraftChange = useRef<string | null>(null);
	const router = useRouter();
	const isBusy = pending || isNavigating;
	const hasChanges = !isSaved && JSON.stringify(draft) !== JSON.stringify(players);
	const rosterKey = draft.map((player) => player.id).join(",");

	function handleDiscard()
	{
		setDraft(players);
		setEditor(null);
		setError("");
	}

	useUnsavedSettingsWarning(hasChanges, isBusy, handleDiscard);

	useEffect(() =>
	{
		if (!editor && focusAfterDraftChange.current !== null && focusAfterDraftChange.current !== rosterKey)
		{
			focusAfterDraftChange.current = null;
			saveButton.current?.focus({ preventScroll: true });
		}
	}, [editor, rosterKey]);

	function handleOpenEditor(nextEditor: PlayerEditor, button: HTMLButtonElement)
	{
		trigger.current = button;
		setEditor(nextEditor);
	}

	function handleApplyPlayer(name: string)
	{
		if (!editor)
		{
			return;
		}

		if (editor.operation === "add")
		{
			setDraft([...draft, {
				id: `new-${nextPlayerId.current++}`,
				name,
				isOwner: false,
			}]);
		}
		else
		{
			setDraft(draft.filter((player) => player.id !== editor.player.id));
		}

		focusAfterDraftChange.current = rosterKey;
		setIsSaved(false);
		setError("");
		setEditor(null);
	}

	async function handleSave()
	{
		if (inFlight.current || isBusy)
		{
			return;
		}

		inFlight.current = true;
		setPending(true);
		setError("");

		try
		{
			if (hasChanges)
			{
				const result = await saveRoundSettings(roundId, {
					initialPlayers: guestSettings(players),
					players: guestSettings(draft),
				});

				if (!result.ok)
				{
					setError(result.error);
					return;
				}
			}

			setIsSaved(true);
			startNavigation(() =>
			{
				router.replace(`/rounds/${roundId}/scorecard?hole=${returnHole}`);
			});
		}
		catch (cause)
		{
			console.error("Could not save round settings:", cause);
			setError("Could not reach the server. Your draft is still here; check the round before retrying.");
		}
		finally
		{
			inFlight.current = false;
			setPending(false);
		}
	}

	return (
		<>
			<div className="section-heading">
				<span>PLAYERS</span>
				<span aria-live="polite">{draft.length} of 4</span>
			</div>
			<div className="round-player-list">
				{draft.map((player) => (
					<section className="player-score settings-player" key={player.id} aria-label={player.name}>
						<PlayerIdentity playerName={player.name}>
							{player.isOwner && <span className="settings-player-owner">You</span>}
						</PlayerIdentity>
						{!player.isOwner && (
							<button
								type="button"
								className="text-button discard-button remove-player-button"
								disabled={isBusy}
								aria-label={`Remove ${player.name}`}
								title={`Remove ${player.name}`}
								aria-haspopup="dialog"
								onClick={(event) => handleOpenEditor({
									operation: "remove",
									player,
								}, event.currentTarget)}
							>
								<svg
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									strokeWidth="1.8"
									strokeLinecap="round"
									strokeLinejoin="round"
									aria-hidden="true"
								>
									<path d="M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6M14 10v6" />
								</svg>
							</button>
						)}
					</section>
				))}
				{draft.length < 4 ? (
					<button
						type="button"
						className="player-score add-player"
						disabled={isBusy}
						aria-haspopup="dialog"
						onClick={(event) => handleOpenEditor({
							operation: "add",
						}, event.currentTarget)}
					>
						<span className="avatar" aria-hidden="true">+</span>
						<span>Add Player</span>
					</button>
				) : (
					<p className="player-capacity" role="status">Maximum of 4 players</p>
				)}
			</div>
			{error && <p className="error-message" role="alert">{error}</p>}
			<footer className="bottom-nav" aria-label="Round settings controls">
				<div className="round-controls">
					<button
						ref={saveButton}
						type="button"
						className="button button-primary"
						disabled={isBusy}
						onClick={handleSave}
					>
						{isBusy ? "Saving..." : "Save"}
					</button>
				</div>
			</footer>
			{editor && (
				<PlayerDialog
					key={editor.operation === "add" ? "add" : `${editor.operation}:${editor.player.id}`}
					playerName={editor.operation === "add" ? undefined : editor.player.name}
					isRemoving={editor.operation === "remove"}
					triggerRef={trigger}
					fallbackFocusRef={saveButton}
					onApply={handleApplyPlayer}
					onClose={() => setEditor(null)}
				/>
			)}
		</>
	);
}
