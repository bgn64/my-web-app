/** Loads an authenticated active round and renders its course heading and interactive scoring UI. */

import { notFound, redirect } from "next/navigation";
import { parseId } from "../../../../_lib/parse-id";
import { requireUser } from "../../../../_features/auth/session";
import { getRound } from "../../../../_features/rounds/data";
import { RoundScoring } from "./_components/round-scoring";

type ScorecardPageProps = {
	params: Promise<{
		roundId: string;
	}>;
	searchParams: Promise<{
		hole?: string;
	}>;
};

export default async function ScorecardPage({ params, searchParams }: ScorecardPageProps)
{
	const { roundId } = await params;
	const id = parseId(roundId);

	if (!id)
	{
		notFound();
	}

	const user = await requireUser(`/rounds/${id}/scorecard`);
	const round = await getRound(user.id, id);

	if (!round)
	{
		notFound();
	}

	if (round.finished_at)
	{
		redirect(`/rounds/${id}`);
	}

	const requestedHole = parseId((await searchParams).hole ?? "");
	const initialHole = requestedHole && requestedHole <= round.snapshot.scorecard.holeCount ? requestedHole : 1;
	const configurationKey = JSON.stringify(round.players.map((player) => [
		player.id,
		player.name,
		player.stats.map((stat) => [stat.id, stat.name, stat.kind, stat.position]),
	]));

	return (
		<div className="page scorecard-page">
			<div className="scorecard-intro">
				<h1>{round.course_name}</h1>
				<p>{round.course_location}</p>
			</div>
			<RoundScoring
				key={`${id}:${configurationKey}`}
				roundId={id}
				initialPlayers={round.players}
				initialHole={initialHole}
			/>
		</div>
	);
}
