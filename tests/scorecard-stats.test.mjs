/** Verifies stat rendering and scoring configuration updates using client-safe round models. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as golfStats from "../shared/rounds/golf-stats.ts";
import * as golfSummary from "../shared/rounds/golf-summary.ts";
import { roundSnapshot } from "./fixtures/course.mjs";

const require = createRequire(import.meta.url);
const root = "../app/(app)/rounds/[roundId]/";

function load(file, modules)
{
	const source = readFileSync(new URL(root + file, import.meta.url), "utf8");
	const compiled = ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			jsx: ts.JsxEmit.ReactJSX,
		},
	}).outputText;
	const exports = {};
	runInNewContext(compiled, {
		exports,
		require: (name) => modules[name] ?? require(name),
		requestAnimationFrame: (callback) => callback(),
	});
	return exports;
}

const values = load("_components/stat-value.tsx", {});
const table = load("_components/round-scorecard-table.tsx", {
	"react": require("react"),
	"./stat-value": values,
	"../../../../../shared/rounds/golf-stats": golfStats,
	"../../../../../shared/rounds/golf-summary": golfSummary,
	"../../../../_components/player-initials": {
		getPlayerInitials: (name) => name.slice(0, 1),
	},
});
const entry = load("scorecard/_components/stat-entry.tsx", {
	"../../_components/stat-value": values,
});

function stat(id, kind, value)
{
	return {
		id,
		name: "A deliberately long duplicate stat label",
		position: id,
		kind,
		values: Array.from({ length: 9 }, (_, index) => ({
			hole_number: index + 1,
			value,
		})),
	};
}

test("scoring resets for stat-only configuration changes, but not ordinary score or stat saves", async () =>
{
	const round = {
		id: 1,
		finished_at: null,
		course_name: "Test course",
		course_location: "Test",
		snapshot: roundSnapshot(),
		players: [{
			id: 7,
			name: "Owner",
			holes: roundSnapshot().scorecard.holes.map((hole) => ({
				...hole,
				strokes: null,
			})),
			stats: [],
		}],
	};
	const page = load("scorecard/page.tsx", {
		"next/navigation": {
			notFound: () => assert.fail("Round should be available"),
			redirect: () => assert.fail("Round should be active"),
		},
		"../../../../../shared/parse-id": {
			parseId: Number,
		},
		"../../../../_lib/session": {
			requireUser: async () => ({
				id: "owner",
			}),
		},
		"../../../../../server/rounds/queries": {
			getRound: async () => round,
		},
		"./_components/round-scoring": {
			RoundScoring: () => null,
		},
	});

	async function scoring()
	{
		const tree = await page.default({
			params: Promise.resolve({
				roundId: "1",
			}),
			searchParams: Promise.resolve({
				hole: "4",
			}),
		});
		return tree.props.children[1];
	}

	const original = await scoring();
	round.players[0].stats.push(stat(1, "numeric", null));
	const added = await scoring();
	assert.notEqual(added.key, original.key);
	assert.equal(added.props.initialPlayers[0].stats.length, 1);
	assert.equal(added.props.initialHole, 4);

	round.players[0].holes[3].strokes = 4;
	round.players[0].stats[0] = golfStats.updateStatValue(round.players[0].stats[0], 4, 0);
	assert.equal((await scoring()).key, added.key);

	round.players[0].stats.push(stat(2, "boolean", null));
	const second = await scoring();
	assert.notEqual(second.key, added.key);
	round.players[0].stats.shift();
	const removed = await scoring();
	assert.notEqual(removed.key, second.key);
	assert.equal(removed.props.initialPlayers[0].stats[0].id, 2);
});

test("scorecard groups duplicate-label stat rows beneath their player and preserves zero/false and complete totals", () =>
{
	const player = {
		id: 1,
		name: "Owner",
		holes: roundSnapshot().scorecard.holes.map((hole) => ({
			...hole,
			strokes: null,
		})),
		stats: [stat(1, "numeric", 0), stat(2, "boolean", false)],
	};
	const html = renderToStaticMarkup(table.RoundScorecardTable({
		players: [player, { ...player, id: 2, name: "Guest", stats: [] }],
	}));
	const rows = [...html.matchAll(/<tr class="(round-scorecard-strokes|round-scorecard-stat)"[\s\S]*?<\/tr>/g)];
	assert.deepEqual(rows.map((match) => match[1]), [
		"round-scorecard-strokes", "round-scorecard-stat", "round-scorecard-stat", "round-scorecard-strokes",
	]);
	assert.match(rows[1][0], /scorecard-stat-name/);
	assert.match(rows[1][0], /aria-label="Owner: A deliberately long duplicate stat label"/);
	assert.equal((rows[1][0].match(/>0</g) ?? []).length, 10);
	assert.equal((rows[2][0].match(/aria-label="False"/g) ?? []).length, 9);
	assert.match(rows[2][0], /<td>0<\/td>/);
	player.stats[1] = golfStats.updateStatValue(player.stats[1], 3, null);
	const incomplete = renderToStaticMarkup(table.RoundScorecardTable({ players: [player] }));
	const incompleteRows = [...incomplete.matchAll(/<tr class="round-scorecard-stat"[\s\S]*?<\/tr>/g)];
	assert.match(incompleteRows[1][0], /<td><span aria-label="Not entered">[^<]+<\/span><\/td><\/tr>$/);
});

function controls(tree)
{
	const children = tree.props.children;
	return children[1].props.children.filter(Boolean);
}

test("stat entry activates, increments, toggles, clears and keeps clear enabled at 99", () =>
{
	const calls = [];
	const onSave = (...args) => calls.push(args);

	for (const [kind, value, next] of [
		["numeric", null, 0],
		["numeric", 0, 1],
		["boolean", null, true],
		["boolean", true, false],
		["boolean", false, true],
	])
	{
		const tree = entry.StatEntry({ stat: stat(1, kind, value), hole: 1, onSave });
		const buttons = controls(tree);
		buttons[0].props.onClick();
		assert.deepEqual(calls.pop(), [1, next]);
		assert.equal(buttons.length, value === null ? 1 : 2);

		if (value !== null)
		{
			buttons[1].props.onClick({
				currentTarget: {
					parentElement: {
						querySelector: () => ({
							focus() {},
						}),
					},
				},
			});
			assert.deepEqual(calls.pop(), [1, null]);
		}
	}

	const tree = entry.StatEntry({ stat: stat(1, "numeric", 99), hole: 1, onSave });
	const buttons = controls(tree);
	assert.equal(buttons[0].props.disabled, true);
	assert.notEqual(buttons[1].props.disabled, true);
	assert.match(renderToStaticMarkup(tree), /Maximum 99; clear to reset/);
});
