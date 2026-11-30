import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { roundSnapshot } from "./fixtures/course.mjs";

function migration(name)
{
	const [up, down] = readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8")
		.split("-- Down Migration");
	return {
		up,
		down,
	};
}

test("stat migration preserves historical rounds and enforces typed ownership and safe rollback", {
	skip: process.env.FAIRWAY_TEST_DB !== "1",
}, async () =>
{
	const pool = new pg.Pool();
	const client = await pool.connect();
	const schema = `stats_${randomUUID().replaceAll("-", "")}`;
	const stats = migration("1793745600004-add-round-stats");

	async function rejects(sql, values, code)
	{
		await client.query("SAVEPOINT constraint_check");
		await assert.rejects(client.query(sql, values), {
			code,
		});
		await client.query("ROLLBACK TO SAVEPOINT constraint_check");
	}

	try
	{
		await client.query("BEGIN");
		await client.query(`CREATE SCHEMA "${schema}"`);
		await client.query(`SET LOCAL search_path TO "${schema}"`);

		for (const name of ["1793745600001-create-auth", "1793745600002-create-golf", "1793745600003-add-round-players"])
		{
			await client.query(migration(name).up);
		}

		await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
			["stat-test", "Test", "stat-migration@example.test"]);
		const owners = [];

		for (const finished of [false, true])
		{
			const round = await client.query(
				`INSERT INTO golf_rounds (user_id, snapshot, finished_at)
				 VALUES ($1, $2, CASE WHEN $3 THEN CURRENT_TIMESTAMP END) RETURNING id`,
				["stat-test", JSON.stringify(roundSnapshot()), finished],
			);
			const roundId = round.rows[0].id;
			const player = await client.query(
				"INSERT INTO round_players (round_id, position) VALUES ($1, 1) RETURNING id", [roundId],
			);
			const playerId = player.rows[0].id;
			owners.push([roundId, playerId]);
			await client.query(
				`INSERT INTO round_scores (round_id, player_id, hole_number, strokes)
				 SELECT $1, $2, n, CASE WHEN n = 1 THEN 4 END FROM generate_series(1, 9) n`,
				[roundId, playerId],
			);
		}

		const before = (await client.query("SELECT * FROM golf_rounds ORDER BY id")).rows;
		const scoresBefore = (await client.query("SELECT * FROM round_scores ORDER BY round_id, hole_number")).rows;
		await client.query(stats.up);
		assert.deepEqual((await client.query("SELECT * FROM golf_rounds ORDER BY id")).rows, before);
		assert.deepEqual((await client.query("SELECT * FROM round_scores ORDER BY round_id, hole_number")).rows, scoresBefore);
		const [roundId, playerId] = owners[0];
		const definition = await client.query(
			`INSERT INTO round_player_stats (round_id, player_id, position, name, kind)
			 VALUES ($1, $2, 1, 'Same', 'numeric'), ($1, $2, 2, 'Same', 'boolean') RETURNING id, kind`,
			[roundId, playerId],
		);
		const numericId = definition.rows[0].id;
		const booleanId = definition.rows[1].id;
		const insert = `INSERT INTO round_stat_values
		 (round_id, player_id, stat_id, kind, hole_number, numeric_value, boolean_value)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`;
		await client.query(insert, [roundId, playerId, numericId, "numeric", 1, 0, null]);
		await client.query(insert, [roundId, playerId, booleanId, "boolean", 1, null, false]);
		await rejects(insert, [roundId, playerId, numericId, "numeric", 2, 100, null], "23514");
		await rejects(insert, [roundId, playerId, numericId, "numeric", 2, null, null], "23514");
		await rejects(insert, [roundId, playerId, numericId, "boolean", 2, null, true], "23503");
		await rejects(insert, [...owners[1], numericId, "numeric", 2, 1, null], "23503");
		await rejects(insert, [roundId, playerId, numericId, "numeric", 10, 1, null], "23503");
		await rejects(stats.down, [], "P0001");
		await client.query("DELETE FROM round_player_stats WHERE round_id = $1", [roundId]);
		assert.equal((await client.query("SELECT * FROM round_stat_values")).rowCount, 0);
		await client.query(stats.down);
		assert.deepEqual((await client.query("SELECT * FROM round_scores ORDER BY round_id, hole_number")).rows, scoresBefore);
	}
	finally
	{
		await client.query("ROLLBACK");
		client.release();
		await pool.end();
	}
});
