/** Validates the private round SQL projection and assembles the resource's readonly public model. */

import type { GolfRound, RoundPlayer, RoundSnapshot, RoundStat } from "../../../shared/rounds/types";
import { isStatKind, isStatName, isStatValue } from "../../../shared/rounds/golf-stats.ts";
import type { StoredRound } from "./stored-round";
import { parseRoundSnapshot } from "./round-snapshot.ts";
import { integer, text } from "./round-validation.ts";

function presentStats(row: StoredRound, playerId: number, snapshot: RoundSnapshot): RoundStat[]
{
	return row.stats.filter((stat) => stat.player_id === playerId).sort((a, b) => a.position - b.position)
		.map((stat): RoundStat =>
		{
			const entered = row.stat_values.filter((value) => value.stat_id === stat.id);
			const base = {
				id: stat.id,
				name: stat.name,
				position: stat.position,
			};

			if (stat.kind === "numeric")
			{
				return {
					...base,
					kind: "numeric",
					values: snapshot.scorecard.holes.map((hole) => ({
						hole_number: hole.hole_number,
						value: entered.find((entry) => entry.hole_number === hole.hole_number)?.numeric_value ?? null,
					})),
				};
			}

			return {
				...base,
				kind: "boolean",
				values: snapshot.scorecard.holes.map((hole) => ({
					hole_number: hole.hole_number,
					value: entered.find((entry) => entry.hole_number === hole.hole_number)?.boolean_value ?? null,
				})),
			};
		});
}

function validateStats(row: StoredRound, snapshot: RoundSnapshot)
{
	if (!Array.isArray(row.stats) || !Array.isArray(row.stat_values) ||
		row.stats.some((stat) => !integer(stat.id, 1, 2147483647) ||
			!integer(stat.position, 1, 2147483647) || !isStatName(stat.name) || stat.name !== stat.name.trim() ||
			!isStatKind(stat.kind) || !row.players.some((player) => player.id === stat.player_id)) ||
		new Set(row.stats.map((stat) => stat.id)).size !== row.stats.length ||
		new Set(row.stats.map((stat) => `${stat.player_id}:${stat.position}`)).size !== row.stats.length ||
		new Set(row.stat_values.map((value) => `${value.stat_id}:${value.hole_number}`)).size !== row.stat_values.length ||
		row.stat_values.some((value) =>
		{
			const stat = row.stats.find((entry) => entry.id === value.stat_id);
			const entered = value.kind === "numeric" ? value.numeric_value : value.boolean_value;
			const unused = value.kind === "numeric" ? value.boolean_value : value.numeric_value;

			return !stat || stat.player_id !== value.player_id || stat.kind !== value.kind ||
				!integer(value.hole_number, 1, snapshot.scorecard.holeCount) ||
				entered === null || unused !== null || !isStatValue(stat.kind, entered);
		}))
	{
		throw new Error("Round has invalid stat definitions or values.");
	}
}

function presentPlayer(
	player: StoredRound["players"][number],
	scores: StoredRound["scores"],
	snapshot: RoundSnapshot,
	stats: RoundStat[],
): RoundPlayer
{
	const playerScores = scores.filter((score) => score.player_id === player.id);

	if (playerScores.length !== snapshot.scorecard.holes.length ||
		playerScores.some((score) => !integer(score.hole_number, 1, snapshot.scorecard.holeCount) ||
			(score.strokes !== null && !integer(score.strokes, 1, 99))) ||
		new Set(playerScores.map((score) => score.hole_number)).size !== playerScores.length)
	{
		throw new Error("Round has invalid or missing player scores.");
	}

	const strokes = new Map(playerScores.map((score) => [score.hole_number, score.strokes]));

	return {
		...player,
		isOwner: player.position === 1,
		stats,
		holes: snapshot.scorecard.holes.map((hole) => ({
			...hole,
			strokes: strokes.get(hole.hole_number)!,
		})),
	};
}

export function presentRound(row: StoredRound): GolfRound
{
	const snapshot = parseRoundSnapshot(row.snapshot);

	if (!Array.isArray(row.players) || row.players.length < 1 || row.players.length > 4 ||
		row.players.some((player) => !integer(player.id, 1, 2147483647) ||
			!integer(player.position, 1, 4) || !text(player.name)) ||
		row.players.filter((player) => player.position === 1).length !== 1 ||
		new Set(row.players.map((player) => player.id)).size !== row.players.length ||
		new Set(row.players.map((player) => player.position)).size !== row.players.length ||
		!Array.isArray(row.scores) || row.scores.some((score) =>
			!row.players.some((player) => player.id === score.player_id)))
	{
		throw new Error("Round has invalid or missing players or player scores.");
	}

	validateStats(row, snapshot);

	return {
		id: row.id,
		started_at: row.started_at,
		finished_at: row.finished_at,
		course_name: snapshot.course.name,
		course_location: snapshot.course.location,
		snapshot,
		players: [...row.players].sort((a, b) => a.position - b.position)
			.map((player) => presentPlayer(player, row.scores, snapshot, presentStats(row, player.id, snapshot))),
	};
}
