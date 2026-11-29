/** Renders shared course details and each golfer's scores by nine for live and completed round views. */

import { summarize } from "../../../../_features/rounds/golf-summary";
import type { RoundPlayer } from "../../../../_features/rounds/types";
import { getPlayerInitials } from "../../../../_components/player-initials";

type RoundScorecardTableProps = {
	players: RoundPlayer[];
	activeHole?: number;
	visibleNine?: 0 | 1;
};

function BlankScore()
{
	return <span aria-label="Not scored">&mdash;</span>;
}

export function RoundScorecardTable({ players, activeHole, visibleNine }: RoundScorecardTableProps)
{
	const holes = players[0].holes;
	const tees = [...new Set(holes.flatMap((hole) => hole.yardages.map((tee) => tee.name)))];
	const nines = [holes.slice(0, 9), holes.slice(9)].filter((nine) => nine.length > 0);

	return (
		<div className="round-scorecard-tables">
			{nines.map((nine, index) =>
			{
				if (visibleNine !== undefined && visibleNine !== index)
				{
					return null;
				}

				const label = index === 0 ? "Front 9" : "Back 9";
				const par = nine.reduce((sum, hole) => sum + hole.par, 0);

				return (
					<div className="round-scorecard-scroll" key={label}>
						<table className="round-scorecard-table">
							<caption className="sr-only">{label}</caption>
							<thead>
								<tr>
									<th scope="col">Hole</th>
									{nine.map((hole) => (
										<th
											key={hole.hole_number}
											scope="col"
											data-current={hole.hole_number === activeHole || undefined}
											aria-current={hole.hole_number === activeHole ? "step" : undefined}
										>
											{hole.hole_number}
										</th>
									))}
									<th scope="col">{index === 0 ? "OUT" : "IN"}</th>
								</tr>
							</thead>
							<tbody>
								<tr>
									<th scope="row">Par</th>
									{nine.map((hole) => (
										<td key={hole.hole_number} data-current={hole.hole_number === activeHole || undefined}>
											{hole.par}
										</td>
									))}
									<td>{par}</td>
								</tr>
								<tr>
									<th scope="row" aria-label="Handicap">HCP</th>
									{nine.map((hole) => (
										<td key={hole.hole_number} data-current={hole.hole_number === activeHole || undefined}>
											{hole.handicap}
										</td>
									))}
									<td><span aria-label="Not applicable">&mdash;</span></td>
								</tr>
								{tees.map((name) =>
								{
									const yardages = nine.map((hole) => hole.yardages.find((tee) => tee.name === name)?.yards);
									const total = yardages.reduce<number | undefined>((sum, yards) =>
										sum === undefined || yards === undefined ? undefined : sum + yards, 0);

									return (
										<tr key={name}>
											<th scope="row" aria-label={`${name} tees (yards)`}>{name}</th>
											{nine.map((hole, i) => (
												<td key={hole.hole_number} data-current={hole.hole_number === activeHole || undefined}>
													{yardages[i] ?? "—"}
												</td>
											))}
											<td>{total ?? "—"}</td>
										</tr>
									);
								})}
								{players.map((player) =>
								{
									const playerNine = player.holes.slice(index * 9, index * 9 + 9);
									const summary = summarize(playerNine);

									return (
										<tr className="round-scorecard-strokes" key={player.id}>
											<th scope="row" aria-label={player.name} title={player.name}>
												{getPlayerInitials(player.name) || "Strokes"}
											</th>
											{playerNine.map((hole) => (
												<td key={hole.hole_number} data-current={hole.hole_number === activeHole || undefined}>
													{hole.strokes ?? <BlankScore />}
												</td>
											))}
											<td>{summary.played ? summary.strokes : <BlankScore />}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				);
			})}
		</div>
	);
}
