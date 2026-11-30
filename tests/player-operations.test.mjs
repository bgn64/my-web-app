/**
 * Tests guest-draft validation, authorization, and atomic add/remove saves, including rejection of name edits.
 * Dedicated-database cases cover score preservation, roster conflicts, rollback, and blank replacement scores.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import ts from "typescript";
import pg from "pg";
import { roundSnapshot } from "./fixtures/course.mjs";
import * as golfStats from "../app/_features/rounds/golf-stats.ts";

function operations(pool, userId)
{
	const modules = {
		"server-only": {},
		"../../_lib/db": { getDb: () => pool },
		"../auth/session": { getSession: async () => userId ? { user: { id: userId } } : null },
		"./golf-stats": golfStats,
	};
	const exports = {};

	for (const file of ["player-operations", "operations", "stat-operations"])
	{
		const source = readFileSync(new URL(`../app/_features/rounds/${file}.ts`, import.meta.url), "utf8");
		const compiled = ts.transpileModule(source, {
			compilerOptions: { module: ts.ModuleKind.CommonJS },
		}).outputText;
		runInNewContext(compiled, {
			exports,
			require: (name) => modules[name] ?? {},
			console: { error() {}, warn() {} },
		});
	}

	return exports;
}

test("settings reject invalid guest drafts and expired sessions before connecting", async () =>
{
	const pool = { connect: () => assert.fail("Invalid settings must not connect") };
	const api = operations(pool, "owner");

	for (const players of [
		[{ id: null, name: "" }],
		[{ id: null, name: " \t " }],
		[{ id: null, name: "a".repeat(81) }],
		[{ id: null, name: null }],
		[{ id: 0, name: "Alex" }],
		[{ id: 1.5, name: "Alex" }],
		[{ id: 2, name: "Alex" }, { id: 2, name: "Duplicate ID" }],
		Array.from({ length: 4 }, () => ({ id: null, name: "Over capacity" })),
	])
	{
		assert.equal((await api.saveRoundSettings(1, { initialPlayers: [], players }, () => {})).ok, false);
	}

	for (const input of [
		null,
		{},
		{ initialPlayers: [{ id: null, name: "Not saved" }], players: [] },
		{ initialPlayers: [{ id: 2, name: "A" }, { id: 2, name: "B" }], players: [] },
	])
	{
		assert.equal((await api.saveRoundSettings(1, input, () => {})).ok, false);
	}

	const valid = { initialPlayers: [], players: [{ id: null, name: "Alex" }] };
	assert.equal((await api.saveRoundSettings(0, valid, () => {})).ok, false);
	assert.equal((await operations(pool, null).saveRoundSettings(1, valid, () => {})).ok, false);
});

async function fixture(count, run)
{
	const pool = new pg.Pool();
	const userId = randomUUID();

	try
	{
		await pool.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
			[userId, "Owner", `${userId}@example.test`]);
		const round = await pool.query(
			"INSERT INTO golf_rounds (user_id, snapshot) VALUES ($1, $2) RETURNING id",
			[userId, JSON.stringify(roundSnapshot(count))],
		);
		const roundId = round.rows[0].id;
		const owner = await pool.query(
			"INSERT INTO round_players (round_id, position) VALUES ($1, 1) RETURNING id", [roundId],
		);
		const ownerId = owner.rows[0].id;
		await pool.query(
			`INSERT INTO round_scores (round_id, player_id, hole_number, strokes)
			 SELECT $1, $2, n, CASE WHEN n = 1 THEN 4 END FROM generate_series(1, $3) n`,
			[roundId, ownerId, count],
		);
		await run({ pool, userId, roundId, ownerId, api: operations(pool, userId) });
	}
	finally
	{
		await pool.query('DELETE FROM "user" WHERE id = $1', [userId]);
		await pool.end();
	}
}

async function guests(pool, roundId)
{
	return (await pool.query(
		"SELECT id, name FROM round_players WHERE round_id = $1 AND position > 1 ORDER BY position", [roundId],
	)).rows;
}

const databaseOptions = { skip: process.env.FAIRWAY_TEST_DB !== "1" };

async function stats(pool, roundId)
{
	return (await pool.query(
		`SELECT id, player_id AS "playerId", name, kind FROM round_player_stats
		 WHERE round_id = $1 ORDER BY player_id, position`, [roundId],
	)).rows;
}

test("stats save atomically for owner/new guest, permit duplicate labels, and persist typed values and clears", databaseOptions, async () =>
{
	for (const count of [9, 18])
	{
		await fixture(count, async ({ pool, roundId, ownerId, api }) =>
		{
			const result = await api.saveRoundSettings(roundId, {
				initialPlayers: [],
				players: [{ id: null, clientId: "new-1", name: "Guest" }],
				initialStats: [],
				stats: [
					{ id: null, playerId: ownerId, name: " Same ", kind: "numeric" },
					{ id: null, playerId: ownerId, name: "Same", kind: "boolean" },
					{ id: null, playerId: "new-1", name: "Putts", kind: "numeric" },
				],
			}, () => {});
			assert.equal(result.ok, true);
			const definitions = await stats(pool, roundId);
			assert.equal(definitions.length, 3);
			const numeric = definitions.find((stat) => stat.playerId === ownerId && stat.kind === "numeric");
			const boolean = definitions.find((stat) => stat.kind === "boolean");
			assert.equal(numeric.name, "Same");
			assert.equal((await pool.query("SELECT * FROM round_stat_values WHERE round_id = $1", [roundId])).rowCount, 0);

			for (const value of [0, 99])
			{
				assert.equal((await api.saveStatValue(roundId, ownerId, numeric.id, 1, value, () => {})).ok, true);
				assert.equal((await pool.query("SELECT numeric_value FROM round_stat_values WHERE stat_id = $1", [numeric.id])).rows[0].numeric_value, value);
			}

			for (const value of [true, false])
			{
				assert.equal((await api.saveStatValue(roundId, ownerId, boolean.id, 1, value, () => {})).ok, true);
				assert.equal((await pool.query("SELECT boolean_value FROM round_stat_values WHERE stat_id = $1", [boolean.id])).rows[0].boolean_value, value);
			}

			for (const value of [-1, 100, 1.5, true, "2", undefined])
			{
				assert.equal((await api.saveStatValue(roundId, ownerId, numeric.id, 1, value, () => {})).ok, false);
			}

			assert.equal((await api.saveStatValue(roundId, ownerId, boolean.id, 1, 0, () => {})).ok, false);
			assert.equal((await api.saveStatValue(roundId, ownerId + 1000, numeric.id, 1, 0, () => {})).ok, false);
			assert.equal((await api.saveStatValue(roundId, ownerId, numeric.id, count + 1, 0, () => {})).ok, false);
			assert.equal((await api.saveStatValue(roundId, ownerId, numeric.id, 1, null, () => {})).ok, true);
			assert.equal((await pool.query("SELECT * FROM round_stat_values WHERE stat_id = $1", [numeric.id])).rowCount, 0);
		});
	}
});

test("stat settings reject stale/type/name edits, preserve values, and cascade removed guests", databaseOptions, async () =>
{
	await fixture(9, async ({ pool, roundId, ownerId, api, userId }) =>
	{
		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers: [],
			players: [{ id: null, clientId: "new-1", name: "Guest" }],
			initialStats: [],
			stats: [
				{ id: null, playerId: ownerId, name: "Putts", kind: "numeric" },
				{ id: null, playerId: "new-1", name: "Hit", kind: "boolean" },
			],
		}, () => {})).ok, true);
		const initialPlayers = await guests(pool, roundId);
		const initialStats = await stats(pool, roundId);
		const ownerStat = initialStats.find((stat) => stat.playerId === ownerId);
		const guestStat = initialStats.find((stat) => stat.playerId !== ownerId);
		assert.equal((await api.saveStatValue(roundId, ownerId, ownerStat.id, 1, 2, () => {})).ok, true);
		assert.equal((await api.saveStatValue(roundId, guestStat.playerId, guestStat.id, 1, false, () => {})).ok, true);
		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers: initialPlayers.map((player) => ({ ...player, clientId: undefined })),
			players: initialPlayers.map((player) => ({ ...player, clientId: undefined })),
			initialStats,
			stats: initialStats,
		}, () => {})).ok, true);

		for (const changes of [{ name: "Renamed" }, { kind: "boolean" }, { playerId: guestStat.playerId }])
		{
			assert.equal((await api.saveRoundSettings(roundId, {
				initialPlayers, players: initialPlayers, initialStats,
				stats: initialStats.map((stat) => stat.id === ownerStat.id ? { ...stat, ...changes } : stat),
			}, () => {})).ok, false);
		}

		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers, players: [], initialStats: [], stats: [],
		}, () => {})).ok, false);
		assert.equal((await operations(pool, null).saveStatValue(roundId, ownerId, ownerStat.id, 1, 3, () => {})).ok, false);
		assert.equal((await operations(pool, `${userId}-other`).saveStatValue(roundId, ownerId, ownerStat.id, 1, 3, () => {})).ok, false);

		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers, players: [], initialStats, stats: [ownerStat],
		}, () => {})).ok, true);
		const values = (await pool.query("SELECT * FROM round_stat_values WHERE round_id = $1", [roundId])).rows;
		assert.equal(values.length, 1);
		assert.equal(values[0].numeric_value, 2);
		assert.equal((await api.saveStatValue(roundId, guestStat.playerId, guestStat.id, 1, true, () => {})).ok, false);
		assert.equal((await api.closeRound(roundId, "finish", () => {})).ok, true);
		assert.equal((await api.saveStatValue(roundId, ownerId, ownerStat.id, 2, 0, () => {})).ok, false);
	});
});

test("one settings save applies additions and removals without affecting retained names or scores", databaseOptions, async () =>
{
	for (const count of [9, 18])
	{
		await fixture(count, async ({ pool, userId, roundId, ownerId, api }) =>
		{
			assert.equal((await api.saveRoundSettings(roundId, {
				initialPlayers: [],
				players: [{ id: null, name: " Alex " }, { id: null, name: "Bob" }],
			}, () => {})).ok, true);
			const initialPlayers = await guests(pool, roundId);
			assert.equal(initialPlayers[0].name, "Alex");
			const [alex, bob] = initialPlayers;
			const blankScores = await pool.query(
				"SELECT strokes FROM round_scores WHERE player_id = $1", [alex.id],
			);
			assert.equal(blankScores.rowCount, count);
			assert.ok(blankScores.rows.every((score) => score.strokes === null));
			assert.equal((await api.saveScore(roundId, alex.id, 1, 7, () => {})).ok, true);
			const maximumName = "a".repeat(80);
			let invalidations = 0;
			assert.equal((await api.saveRoundSettings(roundId, {
				initialPlayers,
				players: [
					{ id: alex.id, name: alex.name },
					{ id: null, name: maximumName },
					{ id: null, name: "Alex" },
				],
			}, (id) =>
			{
				assert.equal(id, roundId);
				invalidations++;
			})).ok, true);
			assert.equal(invalidations, 1);
			const saved = await guests(pool, roundId);
			assert.equal(saved.length, 3);
			assert.equal(saved[0].name, "Alex");
			assert.equal(saved[1].name, maximumName);
			assert.equal(saved[2].name, "Alex");
			assert.equal((await pool.query("SELECT 1 FROM round_scores WHERE player_id = $1", [bob.id])).rowCount, 0);
			assert.equal((await pool.query(
				"SELECT strokes FROM round_scores WHERE player_id = $1 AND hole_number = 1", [alex.id],
			)).rows[0].strokes, 7);
			assert.equal((await pool.query(
				"SELECT strokes FROM round_scores WHERE player_id = $1 AND hole_number = 1", [ownerId],
			)).rows[0].strokes, 4);
			assert.equal((await pool.query("SELECT 1 FROM round_scores WHERE round_id = $1", [roundId])).rowCount,
				count * 4);

			for (const id of [ownerId, 2147483647])
			{
				assert.equal((await api.saveRoundSettings(roundId, {
					initialPlayers: saved, players: [{ id, name: "Invalid guest" }],
				}, () => {})).ok, false);
			}

			assert.equal((await operations(pool, `${userId}-other`).saveRoundSettings(roundId, {
				initialPlayers: saved, players: [],
			}, () => {})).ok, false);
			assert.equal((await api.saveScore(roundId, bob.id, 1, 3, () => {})).ok, false);
			await pool.query("UPDATE golf_rounds SET finished_at = CURRENT_TIMESTAMP WHERE id = $1", [roundId]);
			assert.equal((await api.saveRoundSettings(roundId, {
				initialPlayers: saved, players: [],
			}, () => {})).ok, false);
		});
	}
});

test("competing settings drafts cannot overwrite a newer saved roster or exceed four players", databaseOptions, async () =>
{
	await fixture(9, async ({ pool, roundId, api }) =>
	{
		const results = await Promise.all(["First", "Second"].map((name) =>
			api.saveRoundSettings(roundId, {
				initialPlayers: [],
				players: Array.from({ length: 3 }, () => ({ id: null, name })),
			}, () => {})));
		assert.equal(results.filter((result) => result.ok).length, 1);
		assert.match(results.find((result) => !result.ok).error, /changed elsewhere/);
		assert.equal((await guests(pool, roundId)).length, 3);
		assert.equal((await pool.query("SELECT 1 FROM round_scores WHERE round_id = $1", [roundId])).rowCount, 36);
	});
});

test("failure during a mixed settings save rolls back deletions, additions, and scores", databaseOptions, async () =>
{
	await fixture(9, async ({ pool, userId, roundId, api }) =>
	{
		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers: [],
			players: [{ id: null, name: "Keep" }, { id: null, name: "Remove" }],
		}, () => {})).ok, true);
		const initialPlayers = await guests(pool, roundId);
		await api.saveScore(roundId, initialPlayers[1].id, 1, 6, () => {});
		const beforeScores = (await pool.query(
			"SELECT * FROM round_scores WHERE round_id = $1 ORDER BY player_id, hole_number", [roundId],
		)).rows;
		const failingPool = {
			async connect()
			{
				const client = await pool.connect();
				return {
					query(sql, values)
					{
						if (sql.trimStart().startsWith("INSERT INTO round_scores"))
						{
							throw new Error("Injected score write failure.");
						}

						return client.query(sql, values);
					},
					release: () => client.release(),
				};
			},
		};
		assert.equal((await operations(failingPool, userId).saveRoundSettings(roundId, {
			initialPlayers,
			players: [initialPlayers[0], { id: null, name: "New" }],
		}, () => assert.fail("Must not invalidate"))).ok, false);
		assert.deepEqual(await guests(pool, roundId), initialPlayers);
		assert.deepEqual((await pool.query(
			"SELECT * FROM round_scores WHERE round_id = $1 ORDER BY player_id, hole_number", [roundId],
		)).rows, beforeScores);
	});
});

test("renaming a saved guest is rejected without applying other changes; replacing them starts blank", databaseOptions, async () =>
{
	await fixture(9, async ({ pool, roundId, api }) =>
	{
		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers: [],
			players: [{ id: null, name: "Alex" }, { id: null, name: "Bob" }],
		}, () => {})).ok, true);
		const initialPlayers = await guests(pool, roundId);
		const [alex, bob] = initialPlayers;
		assert.equal((await api.saveScore(roundId, alex.id, 1, 7, () => {})).ok, true);
		const beforeScores = (await pool.query(
			"SELECT * FROM round_scores WHERE round_id = $1 ORDER BY player_id, hole_number", [roundId],
		)).rows;
		const result = await api.saveRoundSettings(roundId, {
			initialPlayers,
			players: [{ id: alex.id, name: "Renamed" }, { id: null, name: "New" }],
		}, () => assert.fail("Rejected rename must not invalidate"));
		assert.equal(result.ok, false);
		assert.match(result.error, /names cannot be edited/);
		assert.deepEqual(await guests(pool, roundId), initialPlayers);
		assert.deepEqual((await pool.query(
			"SELECT * FROM round_scores WHERE round_id = $1 ORDER BY player_id, hole_number", [roundId],
		)).rows, beforeScores);

		assert.equal((await api.saveRoundSettings(roundId, {
			initialPlayers,
			players: [bob, { id: null, name: "Renamed" }],
		}, () => {})).ok, true);
		const replacement = (await guests(pool, roundId)).find((player) => player.name === "Renamed");
		assert.notEqual(replacement.id, alex.id);
		assert.equal((await pool.query("SELECT 1 FROM round_scores WHERE player_id = $1", [alex.id])).rowCount, 0);
		const scores = await pool.query("SELECT strokes FROM round_scores WHERE player_id = $1", [replacement.id]);
		assert.equal(scores.rowCount, 9);
		assert.ok(scores.rows.every((score) => score.strokes === null));
	});
});
