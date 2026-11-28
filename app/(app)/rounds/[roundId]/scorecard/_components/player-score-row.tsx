/**
 * Displays a golfer's identity and running totals in the scoring screen and editor.
 * An optional current-hole score button opens score entry.
 */

import { getPlayerInitials } from "../../../../../_components/player-initials";
import { relativeScore } from "../../../../../_features/rounds/golf-summary";
import type { summarize } from "../../../../../_features/rounds/golf-summary";
import type { RoundHole } from "../../../../../_features/rounds/types";

type RunningScoreProps = {
	summary: ReturnType<typeof summarize>;
};

function RunningScore({ summary }: RunningScoreProps)
{
	return (
		<dl className="running-score" aria-label="Running score">
			<div>
				<dt>Strokes</dt>
				<dd>{summary.played ? summary.strokes : "—"}</dd>
			</div>
			<div className="running-score-to-par">
				<dt>To par</dt>
				<dd>{summary.played ? relativeScore(summary.relative) : "—"}</dd>
			</div>
		</dl>
	);
}

type PlayerScoreRowProps = {
	playerName: string;
	hole: RoundHole;
	summary: ReturnType<typeof summarize>;
	edit?: {
		disabled: boolean;
		onEdit: (trigger: HTMLButtonElement) => void;
	};
};

export function PlayerScoreRow({ playerName, hole, summary, edit }: PlayerScoreRowProps)
{
	const editLabel = hole.strokes === null ? "Enter score" : "Edit score";

	return (
		<section className="player-score" aria-label={`${playerName}'s scores`}>
			<span className="avatar" aria-hidden="true">
				{getPlayerInitials(playerName) || "A"}
			</span>
			<div className="player-score-copy">
				<h2 title={playerName}>{playerName}</h2>
				<RunningScore summary={summary} />
			</div>
			{edit && (
				<button
					type="button"
					className="player-hole-score"
					aria-haspopup="dialog"
					aria-label={`${editLabel} for ${playerName} on hole ${hole.hole_number}`}
					disabled={edit.disabled}
					onClick={(event) => edit.onEdit(event.currentTarget)}
				>
					{hole.strokes ?? "—"}
				</button>
			)}
		</section>
	);
}
