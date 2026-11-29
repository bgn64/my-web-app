/**
 * Loads an owned completed round and presents each golfer's saved scorecard and totals.
 * Active rounds are redirected to live scoring.
 */

import { notFound, redirect } from "next/navigation";
import { parseId } from "../../../_lib/parse-id";
import { requireUser } from "../../../_features/auth/session";
import { getRound } from "../../../_features/rounds/data";
import { relativeScore, summarize } from "../../../_features/rounds/golf-summary";
import { RoundScorecardTable } from "./_components/round-scorecard-table";
import type { RoundPlayer } from "../../../_features/rounds/types";
import { PlayerIdentity } from "./_components/player-identity";

type RoundDetailPageProps = {
	params: Promise<{
		roundId: string;
	}>;
};

function PlayerRoundSummary({ player }: {
	player: RoundPlayer;
})
{
	const summary = summarize(player.holes);

	return (
		<section className="completed-player-summary" aria-label={`${player.name}'s round summary`}>
			<div className="player-score">
				<PlayerIdentity playerName={player.name} />
			</div>
			<div className="summary-card">
				<div>
					<span>STROKES</span>
					<strong>{summary.played ? summary.strokes : "—"}</strong>
				</div>
				<div>
					<span>TO PAR</span>
					<strong>{summary.played ? relativeScore(summary.relative) : "—"}</strong>
				</div>
				<div>
					<span>HOLES SCORED</span>
					<strong>{summary.played}<small> / {summary.total}</small></strong>
				</div>
			</div>
			{summary.played < summary.total && (
				<p className="partial-note">Partial round · Totals include scored holes only.</p>
			)}
		</section>
	);
}

export default async function RoundDetailPage({ params }: RoundDetailPageProps)
{
	const { roundId } = await params;
	const id = parseId(roundId);

	if (!id)
	{
		notFound();
	}

	const user = await requireUser(`/rounds/${id}`);
	const round = await getRound(user.id, id);

	if (!round)
	{
		notFound();
	}

	if (!round.finished_at)
	{
		redirect(`/rounds/${id}/scorecard`);
	}

	return (
		<div className="page">
			<div className="page-intro">
				<span className="eyebrow">COMPLETED ROUND</span>
				<h1>{round.course_name}</h1>
				<p>{new Intl.DateTimeFormat("en-US", {
					dateStyle: "long",
					timeZone: "UTC",
				}).format(new Date(round.finished_at))} · {round.course_location}</p>
			</div>
			<div className="round-player-list">
				{round.players.map((player) => <PlayerRoundSummary key={player.id} player={player} />)}
			</div>
			<div className="section-heading">
				<span>ROUND SCORECARD</span>
				<span>READ ONLY</span>
			</div>
			<RoundScorecardTable players={round.players} />
		</div>
	);
}
