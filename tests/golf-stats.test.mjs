/** Verifies resource behavior and its existing application contracts. */

import test from "node:test";
import assert from "node:assert/strict";
import { isStatName, isStatValue, summarizeStat, updateStatValue } from "../shared/rounds/golf-stats.ts";
import { presentRound } from "../server/rounds/_internal/round-mapper.ts";
import { roundSnapshot } from "./fixtures/course.mjs";

function stat(kind, value)
{
	return {
		id: 1,
		position: 1,
		name: "Test stat",
		kind,
		values: Array.from({ length: 18 }, (_, index) => ({
			hole_number: index + 1,
			value,
		})),
	};
}

const front = Array.from({ length: 9 }, (_, index) => index + 1);
const back = front.map((hole) => hole + 9);

test("both stat totals require every value; zero and false count as entered", () =>
{
	for (const [kind, value, expected] of [["numeric", 0, 0], ["numeric", 99, 891], ["boolean", false, 0], ["boolean", true, 9]])
	{
		const original = stat(kind, value);
		assert.equal(summarizeStat(original, front), expected);
		const cleared = updateStatValue(original, 4, null);
		assert.equal(summarizeStat(cleared, front), null);
		assert.equal(summarizeStat(cleared, back), expected);
		assert.equal(summarizeStat(updateStatValue(cleared, 4, value), front), expected);
		assert.equal(original.values[3].value, value);
		assert.equal(summarizeStat(stat(kind, null), front), null);
	}
});

test("stat validation enforces trimmed names and typed 0–99 integer values", () =>
{
	assert.equal(isStatName("  Putts  "), true);
	assert.equal(isStatName(" "), false);
	assert.equal(isStatName("a".repeat(81)), false);

	for (const value of [-1, 100, 1.5, true, false, "0", undefined, NaN])
	{
		assert.equal(isStatValue("numeric", value), false);
		assert.throws(() => updateStatValue(stat("numeric", null), 1, value), /Invalid/);
	}

	for (const value of [0, 99, null])
	{
		assert.equal(isStatValue("numeric", value), true);
	}

	assert.equal(isStatValue("boolean", false), true);
	assert.equal(isStatValue("boolean", 0), false);
	assert.throws(() => updateStatValue(stat("boolean", null), 19, true), /Invalid/);
});

function storedRound(count)
{
	const snapshot = roundSnapshot(count);
	return {
		id: 1,
		started_at: new Date(),
		finished_at: null,
		snapshot,
		players: [{ id: 7, position: 1, name: "Owner" }],
		scores: snapshot.scorecard.holes.map((hole) => ({
			player_id: 7,
			hole_number: hole.hole_number,
			strokes: null,
		})),
		stats: [
			{ id: 2, player_id: 7, position: 2, name: "Same", kind: "boolean" },
			{ id: 1, player_id: 7, position: 1, name: "Same", kind: "numeric" },
		],
		stat_values: [
			{ stat_id: 1, player_id: 7, hole_number: 1, kind: "numeric", numeric_value: 0, boolean_value: null },
			{ stat_id: 2, player_id: 7, hole_number: 1, kind: "boolean", numeric_value: null, boolean_value: false },
		],
	};
}

test("round hydration preserves duplicate labels, zero/false, ordering and blank holes on both layouts", () =>
{
	for (const count of [9, 18])
	{
		const round = presentRound(storedRound(count));
		const [numeric, boolean] = round.players[0].stats;
		assert.deepEqual(round.players[0].stats.map((entry) => entry.id), [1, 2]);
		assert.equal(numeric.values[0].value, 0);
		assert.equal(boolean.values[0].value, false);
		assert.equal(numeric.values[1].value, null);
		assert.equal(boolean.values.length, count);
		assert.equal(summarizeStat(numeric, front), null);
		assert.ok(round.players[0].holes.every((hole) => hole.strokes === null));
	}
});

test("round hydration rejects corrupt stat ownership, kind, values and duplicate holes", () =>
{
	for (const mutate of [
		(row) => row.stats[0].player_id = 99,
		(row) => row.stats[0].kind = "text",
		(row) => row.stats[0].position = 1,
		(row) => row.stat_values[0].numeric_value = 100,
		(row) => row.stat_values[0].boolean_value = false,
		(row) => row.stat_values[0].player_id = 99,
		(row) => row.stat_values[0].hole_number = 10,
		(row) => row.stat_values.push({ ...row.stat_values[0] }),
	])
	{
		const row = storedRound(9);
		mutate(row);
		assert.throws(() => presentRound(row), /invalid stat/);
	}
});
