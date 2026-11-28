/**
 * Presents stroke selection for the current golfer and hole in a modal bottom sheet.
 * Owns dialog focus, scroll locking, and dismissal; the parent handles score persistence.
 */

import { useEffect, useRef } from "react";
import type { RefObject, SyntheticEvent } from "react";
import type { RoundHole } from "../../../../../_features/rounds/types";
import type { summarize } from "../../../../../_features/rounds/golf-summary";
import { HoleInfo } from "./hole-navigation";
import { PlayerScoreRow } from "./player-score-row";
import { ScoreSaveStatus } from "./score-save-status";

type ScoreEditorProps = {
	hole: RoundHole;
	playerName: string;
	summary: ReturnType<typeof summarize>;
	triggerRef: RefObject<HTMLButtonElement | null>;
	saveError: string | null;
	onRetry: () => void;
	onSave: (strokes: number | null) => void;
	onClose: () => void;
};

const strokeOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

export function ScoreEditor({ hole, playerName, summary, triggerRef, saveError, onRetry, onSave, onClose }: ScoreEditorProps)
{
	const dialog = useRef<HTMLDialogElement>(null);
	const title = useRef<HTMLHeadingElement>(null);

	useEffect(() =>
	{
		const element = dialog.current;
		const trigger = triggerRef.current;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		element?.showModal();
		title.current?.focus({ preventScroll: true });

		return () =>
		{
			element?.close();
			document.body.style.overflow = previousOverflow;
			trigger?.focus({ preventScroll: true });
		};
	}, [triggerRef]);

	function handleCancel(event: SyntheticEvent<HTMLDialogElement>)
	{
		event.preventDefault();
		onClose();
	}

	return (
		<dialog ref={dialog} className="dialog score-editor" aria-labelledby="score-editor-title" onCancel={handleCancel}>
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
			<div className="score-editor-footer">
				<ScoreSaveStatus error={saveError} onRetry={onRetry} />
				<button type="button" className="button button-primary full-width" onClick={onClose}>
					Done
				</button>
			</div>
		</dialog>
	);
}
