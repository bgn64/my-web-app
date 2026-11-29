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

function operations(pool, userId)
{
	const modules = {
		"server-only": {},
		"../../_lib/db": { getDb: () => pool },
		"../auth/session": { getSession: async () => userId ? { user: { id: userId } } : null },
	};
	const exports = {};

	for (const file of ["player-operations", "operations"])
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
