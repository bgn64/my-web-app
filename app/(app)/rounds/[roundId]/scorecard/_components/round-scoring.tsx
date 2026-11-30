/**
 * Coordinates live multiplayer scoring, hole selection, score saving, settings navigation, and round completion.
 * Composes the table and route-local UI while keeping save and close sequencing together.
 */

"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { closeRound, saveScore, saveStatValue } from "../../../../../_features/rounds/actions";
import type { RoundPlayer } from "../../../../../_features/rounds/types";
import { summarize } from "../../../../../_features/rounds/golf-summary";
import { updateStatValue } from "../../../../../_features/rounds/golf-stats";
import { RoundScorecardTable } from "../../_components/round-scorecard-table";
import { ScoreSaveQueue } from "./score-save-queue";
import { HoleNavigation } from "./hole-navigation";
import { PlayerScoreRow } from "./player-score-row";
import { RoundCloseDialog } from "./round-close-dialog";
import { ScoreEditor } from "./score-editor";
import { ScoreSaveStatus } from "./score-save-status";

/** Warn before browser navigation while the score queue still has unsaved work. */
function useUnsavedScoreWarning(saveQueue: ScoreSaveQueue)
{
	useEffect(() =>
	{
		function beforeUnload(event: BeforeUnloadEvent)
		{
			if (saveQueue.getSnapshot().hasUnsavedChanges)
			{
				event.preventDefault();
			}
		}

		function warnBeforeNavigation(event: MouseEvent)
		{
			if (!saveQueue.getSnapshot().hasUnsavedChanges)
			{
				return;
			}

			if (!(event.target instanceof Element) || !event.target.closest("a[href]"))
			{
				return;
			}

			if (!window.confirm("Your scores or stats have not been saved yet. Leave this page?"))
			{
				event.preventDefault();
			}
		}

		window.addEventListener("beforeunload", beforeUnload);
		document.addEventListener("click", warnBeforeNavigation, true);

		return () =>
		{
			window.removeEventListener("beforeunload", beforeUnload);
			document.removeEventListener("click", warnBeforeNavigation, true);
		};
	}, [saveQueue]);
}

type RoundScoringProps = {
	roundId: number;
	initialPlayers: RoundPlayer[];
	initialHole: number;
};

export function RoundScoring({ roundId, initialPlayers, initialHole }: RoundScoringProps)
{
	const [players, setPlayers] = useState(initialPlayers);
	const latestPlayers = useRef(initialPlayers);
	const [selectedIndex, setSelectedIndex] = useState(initialHole - 1);
	const [editing, setEditing] = useState<{
		playerId: number;
		holeIndex: number;
	} | null>(null);
	const editorTrigger = useRef<HTMLButtonElement>(null);
	const [saveQueue] = useState(() =>
		new ScoreSaveQueue(
			(playerId, hole, strokes) => saveScore(roundId, playerId, hole, strokes),
			(playerId, statId, hole, value) => saveStatValue(roundId, playerId, statId, hole, value),
		));
	const { error: saveError } = useSyncExternalStore(saveQueue.subscribe, saveQueue.getSnapshot, saveQueue.getSnapshot);
	const [closing, setClosing] = useState<"finish" | "discard" | null>(null);
	const [operationPending, setPending] = useState(false);
	const [isNavigating, startNavigation] = useTransition();
	const pending = operationPending || isNavigating;
	const [closeError, setCloseError] = useState("");
	const [settingsError, setSettingsError] = useState("");
	const closingInFlight = useRef(false);
	const router = useRouter();
	const holes = players[0].holes;
	const editingPlayer = players.find((player) => player.id === editing?.playerId);
	const hole = editing && editingPlayer ? editingPlayer.holes[editing.holeIndex] : undefined;
	const selectedHole = holes[selectedIndex];

	useUnsavedScoreWarning(saveQueue);

	function save(strokes: number | null)
	{
		if (!editing || closingInFlight.current)
		{
			return;
		}

		const currentPlayer = latestPlayers.current.find((player) => player.id === editing.playerId);

		if (!currentPlayer)
		{
			throw new Error("The edited player is no longer in this round.");
		}

		const current = currentPlayer.holes[editing.holeIndex];

		if (strokes === current.strokes)
		{
			return;
		}

		const updated = latestPlayers.current.map((player) => player.id === editing.playerId ? {
			...player,
			holes: player.holes.map((item, i) => i === editing.holeIndex ? {
				...item,
				strokes,
			} : item),
		} : player);
		latestPlayers.current = updated;
		setPlayers(updated);
		saveQueue.enqueue(editing.playerId, current.hole_number, strokes);
	}

	function handleSaveStat(statId: number, value: number | boolean | null)
	{
		if (!editing || closingInFlight.current)
		{
			return;
		}

		const player = latestPlayers.current.find((entry) => entry.id === editing.playerId);
		const stat = player?.stats.find((entry) => entry.id === statId);
		const holeNumber = player?.holes[editing.holeIndex].hole_number;

		if (!player || !stat || holeNumber === undefined)
		{
			throw new Error("The edited stat or player is no longer in this round.");
		}

		const updatedStat = updateStatValue(stat, holeNumber, value);
		const updated = latestPlayers.current.map((entry) => entry.id === player.id ? {
			...entry,
			stats: entry.stats.map((item) => item.id === statId ? updatedStat : item),
		} : entry);
		latestPlayers.current = updated;
		setPlayers(updated);
		saveQueue.enqueueStat(player.id, statId, holeNumber, value);
	}

	async function handleClose()
	{
		if (!closing || closingInFlight.current)
		{
			return;
		}

		closingInFlight.current = true;
		setPending(true);
		setCloseError("");
		let closed = false;

		try
		{
			if (closing === "finish" && !await saveQueue.flush())
			{
				setCloseError("Some scores or stats could not be saved. Choose Keep playing, then Retry before finishing.");
				return;
			}

			if (closing === "discard")
			{
				await saveQueue.pause();
			}

			const result = await closeRound(roundId, closing);

			if (!result.ok)
			{
				setCloseError(result.error);
			}
			else
			{
				if (closing === "discard")
				{
					saveQueue.discardPending();
				}

				router.push(closing === "finish" ? `/rounds/${roundId}` : "/play");
				router.refresh();
				closed = true;
			}
		}
		catch (error)
		{
			console.error("Could not close round:", error);
			setCloseError("Could not reach the server. Please check the round before retrying.");
		}
		finally
		{
			if (!closed)
			{
				if (closing === "discard")
				{
					saveQueue.resume();
				}

				closingInFlight.current = false;
				setPending(false);
			}
		}
	}

	function handleEditScore(playerId: number, trigger: HTMLButtonElement)
	{
		editorTrigger.current = trigger;
		setEditing({
			playerId,
			holeIndex: selectedIndex,
		});
	}

	function handleChangeHole(offset: -1 | 1)
	{
		const nextIndex = Math.max(0, Math.min(holes.length - 1, selectedIndex + offset));
		setSelectedIndex(nextIndex);
		window.history.replaceState(null, "", `/rounds/${roundId}/scorecard?hole=${nextIndex + 1}`);
	}

	async function handleOpenSettings()
	{
		if (closingInFlight.current)
		{
			return;
		}

		closingInFlight.current = true;
		setPending(true);
		setSettingsError("");

		if (!await saveQueue.flush())
		{
			setSettingsError("Save your pending scores and stats using Retry before opening round settings.");
			closingInFlight.current = false;
			setPending(false);
			return;
		}

		window.history.replaceState(null, "", `/rounds/${roundId}/scorecard?hole=${selectedIndex + 1}`);
		startNavigation(() =>
		{
			router.push(`/rounds/${roundId}/settings?hole=${selectedIndex + 1}`);
		});
		// Reset before the cached scoring page is restored through browser Back.
		closingInFlight.current = false;
		setPending(false);
	}

	function handleRetry()
	{
		setSettingsError("");
		saveQueue.retry();
	}

	function handleDismissConfirm()
	{
		setClosing(null);
		setCloseError("");
	}

	return (
		<>
			<RoundScorecardTable
				players={players}
				activeHole={selectedHole.hole_number}
				visibleNine={selectedIndex < 9 ? 0 : 1}
			/>
			<HoleNavigation
				hole={selectedHole}
				canGoPrevious={!pending && selectedIndex > 0}
				canGoNext={!pending && selectedIndex < holes.length - 1}
				onChangeHole={handleChangeHole}
			/>
			<div className="round-player-list">
				{players.map((player) => (
					<PlayerScoreRow
						key={player.id}
						playerName={player.name}
						hole={player.holes[selectedIndex]}
						summary={summarize(player.holes)}
						edit={{
							disabled: pending,
							onEdit: (trigger) => handleEditScore(player.id, trigger),
						}}
					/>
				))}
			</div>
			{!hole && <ScoreSaveStatus error={saveError} disabled={pending} onRetry={handleRetry} />}
			{settingsError && <p className="error-message" role="alert">{settingsError}</p>}
			{hole && editingPlayer && (
				<ScoreEditor
					hole={hole}
					playerName={editingPlayer.name}
					stats={editingPlayer.stats}
					summary={summarize(editingPlayer.holes)}
					triggerRef={editorTrigger}
					saveError={saveError}
					onRetry={handleRetry}
					onSave={save}
					onSaveStat={handleSaveStat}
					onClose={() => setEditing(null)}
				/>
			)}
			<footer className="bottom-nav" aria-label="Round controls">
				<div className="round-controls">
					<button
						type="button"
						className="text-button round-settings-button"
						aria-label="Round settings"
						title="Round settings"
						disabled={pending}
						onClick={handleOpenSettings}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
							<path d="m9 3-.6 2.2-2 .9-2-.6-2 3.5 1.5 1.6v2.8L2.4 15l2 3.5 2-.6 2 .9L9 21h6l.6-2.2 2-.9 2 .6 2-3.5-1.5-1.6v-2.8L21.6 9l-2-3.5-2 .6-2-.9L15 3Z" />
							<circle cx="12" cy="12" r="3" />
						</svg>
					</button>
					<button
						type="button"
						className="text-button discard-button"
						disabled={pending}
						onClick={() => setClosing("discard")}
					>
						Discard round
					</button>
					<button
						type="button"
						className="button button-primary"
						disabled={pending}
						onClick={() => setClosing("finish")}
					>
						Finish round
					</button>
				</div>
			</footer>
			{closing && (
				<RoundCloseDialog
					closing={closing}
					pending={pending}
					error={closeError}
					players={players.map((player) => ({
						id: player.id,
						name: player.name,
						...summarize(player.holes),
					}))}
					onClose={handleDismissConfirm}
					onConfirm={handleClose}
				/>
			)}
		</>
	);
}
