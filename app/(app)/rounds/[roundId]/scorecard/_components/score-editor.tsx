/**
 * Presents stroke selection for the current golfer and hole in a modal bottom sheet.
 * Owns dialog focus, scroll locking, and dismissal; the parent handles score persistence.
 */

import { useRef } from "react";
import type { KeyboardEvent, RefObject, SyntheticEvent } from "react";
import type { RoundHole, RoundStat } from "../../../../../../shared/rounds/types";
import type { summarize } from "../../../../../../shared/rounds/golf-summary";
import { HoleInfo } from "./hole-navigation";
import { PlayerScoreRow } from "./player-score-row";
import { ScoreSaveStatus } from "./score-save-status";
import { useRoundDialog } from "../../_components/use-round-dialog";
import { StatEntry } from "./stat-entry";

type ScoreEditorProps = {
	hole: RoundHole;
	playerName: string;
	stats: readonly RoundStat[];
	summary: ReturnType<typeof summarize>;
	triggerRef: RefObject<HTMLButtonElement | null>;
	saveError: string | null;
	onRetry: () => void;
	onSave: (strokes: number | null) => void;
	onSaveStat: (statId: number, value: number | boolean | null) => void;
	onClose: () => void;
};

const strokeOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

export function ScoreEditor({
	hole,
	playerName,
	stats,
	summary,
	triggerRef,
	saveError,
	onRetry,
	onSave,
	onSaveStat,
	onClose,
}: ScoreEditorProps)
{
	const title = useRef<HTMLHeadingElement>(null);
	const dialog = useRoundDialog(triggerRef, title);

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

	return (
		<dialog
			ref={dialog}
			className="dialog score-editor"
			aria-labelledby="score-editor-title"
			onCancel={handleCancel}
			onKeyDown={handleKeyDown}
		>
			<div className="score-editor-header">
				<HoleInfo hole={hole} titleRef={title} titleId="score-editor-title" />
				<PlayerScoreRow playerName={playerName} hole={hole} summary={summary} />
			</div>
			<div className="score-editor-entry">
				<span className="eyebrow" id="score-options-label">STROKES</span>
				<div className="score-options" role="group" aria-labelledby="score-options-label">
					<button
						type="button"
						className="score-option-empty"
						aria-pressed={hole.strokes === null}
						onClick={() => onSave(null)}
					>
						No score
					</button>
					{strokeOptions.map((score) => (
						<button
							key={score}
							type="button"
							aria-label={score === 1 ? "1 stroke" : `${score} strokes`}
							aria-pressed={hole.strokes === score}
							onClick={() => onSave(score)}
						>
							{score}
						</button>
					))}
				</div>
			</div>
			{stats.length > 0 && (
				<section className="score-editor-stats" aria-label={`${playerName}'s stats on hole ${hole.hole_number}`}>
					<span className="eyebrow">STATS</span>
					{stats.map((stat) => (
						<StatEntry key={stat.id} stat={stat} hole={hole.hole_number} onSave={onSaveStat} />
					))}
				</section>
			)}
			<div className="score-editor-footer">
				<ScoreSaveStatus error={saveError} onRetry={onRetry} />
				<button type="button" className="button button-primary full-width" onClick={onClose}>
					Done
				</button>
			</div>
		</dialog>
	);
}
