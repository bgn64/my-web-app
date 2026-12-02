/**
 * Loads an authenticated active round's player roster and preserves the selected hole for return navigation.
 * Completed rounds use the read-only detail view.
 */

import { notFound, redirect } from "next/navigation";
import { parseId } from "../../../../../shared/parse-id";
import { requireUser } from "../../../../_lib/session";
import { getRound } from "../../../../../server/rounds/queries";
import { RoundSettings } from "./_components/round-settings";

type SettingsPageProps = {
	params: Promise<{
		roundId: string;
	}>;
	searchParams: Promise<{
		hole?: string;
	}>;
};

export default async function SettingsPage({ params, searchParams }: SettingsPageProps)
{
	const id = parseId((await params).roundId);

	if (!id)
	{
		notFound();
	}

	await requireUser(`/rounds/${id}/settings`);
	const round = await getRound(id);

	if (!round)
	{
		notFound();
	}

	if (round.finished_at)
	{
		redirect(`/rounds/${id}`);
	}

	const requestedHole = parseId((await searchParams).hole ?? "");
	const returnHole = requestedHole && requestedHole <= round.snapshot.scorecard.holeCount ? requestedHole : 1;

	return (
		<div className="page round-settings-page">
			<div className="page-intro">
				<h1>Round settings</h1>
			</div>
			<RoundSettings
				key={`${id}:${JSON.stringify(round.players.map((player) => [
					player.id,
					player.name,
					player.stats.map((stat) => [stat.id, stat.name, stat.kind]),
				]))}`}
				roundId={id}
				players={round.players.map(({ id, name, isOwner, stats }) => ({
					id,
					name,
					isOwner,
					stats: stats.map(({ id, name, kind }) => ({
						id,
						name,
						kind,
					})),
				}))}
				returnHole={returnHole}
			/>
		</div>
	);
}
