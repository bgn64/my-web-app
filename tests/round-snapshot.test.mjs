/** Tests historical snapshot validation and multiplayer presentation, including independent scores and stable ordering. */

import test from "node:test";
import assert from "node:assert/strict";
import { parseRoundSnapshot } from "../server/rounds/_internal/round-snapshot.ts";
import { presentRound } from "../server/rounds/_internal/round-mapper.ts";
import { roundSnapshot } from "./fixtures/course.mjs";

test("snapshot presentation reads only historical golf data and separate scores", () =>
{
	for (const count of [9, 18])
	{
		const snapshot = roundSnapshot(count);
		const round = presentRound({
			id: 3,
			started_at: new Date(),
			finished_at: null,
			snapshot,
			stats: [],
			stat_values: [],
			players: [{
				id: 7,
				position: 1,
				name: "Owner",
			}],
			scores: snapshot.scorecard.holes.map((hole) => ({
				player_id: 7,
				hole_number: hole.hole_number,
				strokes: hole.hole_number === 1 ? 3 : null,
			})),
		});

		assert.deepEqual(round.snapshot, snapshot);
		assert.equal(round.course_name, snapshot.course.name);
		assert.equal(round.players[0].holes[0].strokes, 3);
		assert.equal(round.players[0].holes[1].strokes, null);
		assert.equal(snapshot.scorecard.holes[0].strokes, undefined);
		assert.equal(round.snapshot.scorecard.tees[0].ratings[1].color, "Blue");
	}
});

test("invalid snapshot versions, golfing fields, and missing/invalid scores fail explicitly", () =>
{
	for (const mutate of [
		(s) =>
		{
			s.version = 2;
		},
		(s) =>
		{
			s.course.name = "";
		},
		(s) =>
		{
			s.scorecard.holes.pop();
		},
		(s) =>
		{
			s.scorecard.holes[0].par = 0;
		},
		(s) =>
		{
			s.scorecard.tees[0].ratings[0].slope = 999;
		},
		(s) =>
		{
			s.scorecard.tees[0].yardages["1"] = 0;
		},
		(s) =>
		{
			s.scorecard.tees[0].totalYards = 1;
		},
	])
	{
		const snapshot = roundSnapshot();
		mutate(snapshot);
		assert.throws(() => parseRoundSnapshot(snapshot), /invalid or unsupported/);
	}

	for (const strokes of [0, 100, undefined])
	{
		const snapshot = roundSnapshot();
		const scores = snapshot.scorecard.holes.map((h) => ({
			player_id: 7,
			hole_number: h.hole_number,
			strokes,
		}));
		assert.throws(() => presentRound({
			snapshot,
			stats: [],
			stat_values: [],
			players: [{
				id: 7,
				position: 1,
				name: "Owner",
			}],
			scores,
		}), /invalid or missing/);
	}

	assert.throws(() => presentRound({
		snapshot: roundSnapshot(),
		scores: [],
	}), /invalid or missing/);
});

test("players with identical names have independent hole scores and stable ordering", () =>
{
	const snapshot = roundSnapshot();
	const players = [
		{ id: 9, position: 3, name: "Alex" },
		{ id: 7, position: 1, name: "Alex" },
	];
	const scores = players.flatMap((player) => snapshot.scorecard.holes.map((hole) => ({
		player_id: player.id,
		hole_number: hole.hole_number,
		strokes: hole.hole_number === 1 ? player.id : null,
	})));
	const round = presentRound({ id: 1, snapshot, players, scores, stats: [], stat_values: [] });

	assert.deepEqual(round.players.map((player) => player.id), [7, 9]);
	assert.equal(round.players[0].isOwner, true);
	assert.equal(round.players[1].isOwner, false);
	assert.equal(round.players[0].holes[0].strokes, 7);
	assert.equal(round.players[1].holes[0].strokes, 9);

	assert.throws(() => presentRound({
		snapshot,
		players,
		scores: scores.slice(1),
		stats: [],
		stat_values: [],
	}), /invalid or missing/);
	assert.throws(() => presentRound({ snapshot, players: players.slice(0, 1), scores }), /invalid or missing/);
	assert.throws(() => presentRound({
		snapshot,
		players,
		scores: [...scores, { player_id: 99, hole_number: 1, strokes: 4 }],
	}), /invalid or missing/);
});
