/**
 * Coordinates live round scoring, hole selection, score saving, and round completion.
 * Composes the table and route-local UI while keeping save and close sequencing together.
 */

"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { closeRound, saveScore } from "../../../../../_features/rounds/actions";
import type { RoundHole } from "../../../../../_features/rounds/types";
import { summarize } from "../../../../../_features/rounds/golf-summary";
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

			if (!window.confirm("Your scores have not been saved yet. Leave this page?"))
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
	initialHoles: RoundHole[];
	playerName: string;
};

export function RoundScoring({ roundId, initialHoles, playerName }: RoundScoringProps)
{
	const [holes, setHoles] = useState(initialHoles);
	const latestHoles = useRef(initialHoles);
	const [selectedIndex, setSelectedIndex] = useState(0);
	const [editingIndex, setEditingIndex] = useState<number | null>(null);
	const editorTrigger = useRef<HTMLButtonElement>(null);
	const [saveQueue] = useState(() => new ScoreSaveQueue((hole, strokes) => saveScore(roundId, hole, strokes)));
	const { error: saveError } = useSyncExternalStore(saveQueue.subscribe, saveQueue.getSnapshot, saveQueue.getSnapshot);
	const [closing, setClosing] = useState<"finish" | "discard" | null>(null);
	const [pending, setPending] = useState(false);
	const [closeError, setCloseError] = useState("");
	const closingInFlight = useRef(false);
	const router = useRouter();
	const hole = editingIndex === null ? undefined : holes[editingIndex];
	const selectedHole = holes[selectedIndex];
	const summary = summarize(holes);

	useUnsavedScoreWarning(saveQueue);

	function save(strokes: number | null)
	{
		if (editingIndex === null || closingInFlight.current)
		{
			return;
		}

		const current = latestHoles.current[editingIndex];

		if (strokes === current.strokes)
		{
			return;
		}

		const updated = latestHoles.current.map((item, i) => i === editingIndex ? {
			...item,
			strokes,
		} : item);
		latestHoles.current = updated;
		setHoles(updated);
		saveQueue.enqueue(current.hole_number, strokes);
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
				setCloseError("Some scores could not be saved. Choose Keep playing, then Retry before finishing.");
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

	function handleEditScore(trigger: HTMLButtonElement)
	{
		editorTrigger.current = trigger;
		setEditingIndex(selectedIndex);
	}

	function handleChangeHole(offset: -1 | 1)
	{
		setSelectedIndex((current) => Math.max(0, Math.min(holes.length - 1, current + offset)));
	}

	function handleRetry()
	{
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
				holes={holes}
				activeHole={selectedHole.hole_number}
				visibleNine={selectedIndex < 9 ? 0 : 1}
				playerName={playerName}
			/>
			<HoleNavigation
				hole={selectedHole}
				canGoPrevious={!pending && selectedIndex > 0}
				canGoNext={!pending && selectedIndex < holes.length - 1}
				onChangeHole={handleChangeHole}
			/>
			<PlayerScoreRow
				playerName={playerName}
				hole={selectedHole}
				summary={summary}
				edit={{
					disabled: pending,
					onEdit: handleEditScore,
				}}
			/>
			{!hole && <ScoreSaveStatus error={saveError} disabled={pending} onRetry={handleRetry} />}
			{hole && editingIndex !== null && (
				<ScoreEditor
					hole={hole}
					playerName={playerName}
					summary={summary}
					triggerRef={editorTrigger}
					saveError={saveError}
					onRetry={handleRetry}
					onSave={save}
					onClose={() => setEditingIndex(null)}
				/>
			)}
			<footer className="bottom-nav" aria-label="Round controls">
				<div className="round-controls">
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
					summary={summary}
					onClose={handleDismissConfirm}
					onConfirm={handleClose}
				/>
			)}
		</>
	);
}
