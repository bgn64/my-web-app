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
};

export default async function ScorecardPage({ params }: ScorecardPageProps)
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

	if (!round.holes.length)
	{
		throw new Error("Round has no scorecard.");
	}

	return (
		<div className="page scorecard-page">
			<div className="scorecard-intro">
				<h1>{round.course_name}</h1>
				<p>{round.course_location}</p>
			</div>
			<RoundScoring roundId={id} initialHoles={round.holes} playerName={user.name} />
		</div>
	);
}
