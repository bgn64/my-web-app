/**
 * Verifies multiplayer migration preserves historical owner scores and enforces participant-score ownership.
 * Exercises rollback protection in an isolated schema within a dedicated test database.
 */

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
	return { up, down };
}

test("multiplayer migration preserves active/completed owner scores and prevents mismatched score ownership", {
	skip: process.env.FAIRWAY_TEST_DB !== "1",
}, async () =>
{
	const pool = new pg.Pool();
	const client = await pool.connect();
	const schema = `migration_${randomUUID().replaceAll("-", "")}`;
	const multiplayer = migration("1793745600003-add-round-players");

	try
	{
		await client.query("BEGIN");
		await client.query(`CREATE SCHEMA "${schema}"`);
		await client.query(`SET LOCAL search_path TO "${schema}"`);
		await client.query(migration("1793745600001-create-auth").up);
		await client.query(migration("1793745600002-create-golf").up);
		await client.query('INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)',
			["migration-owner", "Owner", "migration@example.test"]);

		for (const finished of [false, true])
		{
			const round = await client.query(
				`INSERT INTO golf_rounds (user_id, snapshot, finished_at)
				 VALUES ($1, $2, CASE WHEN $3 THEN CURRENT_TIMESTAMP END) RETURNING id`,
				["migration-owner", JSON.stringify(roundSnapshot()), finished],
			);
			await client.query(
				`INSERT INTO round_scores (round_id, hole_number, strokes)
				 SELECT $1, n, CASE WHEN n = 1 THEN 99 WHEN n = 2 THEN 4 END FROM generate_series(1, 9) n`,
				[round.rows[0].id],
			);
		}

		const before = (await client.query(
			"SELECT round_id, hole_number, strokes FROM round_scores ORDER BY round_id, hole_number",
		)).rows;
		const roundsBefore = (await client.query("SELECT * FROM golf_rounds ORDER BY id")).rows;
		await client.query(multiplayer.up);
		assert.deepEqual((await client.query(
			"SELECT round_id, hole_number, strokes FROM round_scores ORDER BY round_id, hole_number",
		)).rows, before);
		assert.deepEqual((await client.query("SELECT * FROM golf_rounds ORDER BY id")).rows, roundsBefore);
		const owners = (await client.query("SELECT * FROM round_players ORDER BY round_id")).rows;
		assert.equal(owners.length, 2);
		assert.ok(owners.every((owner) => owner.position === 1 && owner.name === null));

		await client.query("SAVEPOINT membership");
		await assert.rejects(client.query(
			"UPDATE round_scores SET player_id = $1 WHERE round_id = $2",
			[owners[1].id, owners[0].round_id],
		), { code: "23503" });
		await client.query("ROLLBACK TO SAVEPOINT membership");
		await client.query(
			"INSERT INTO round_players (round_id, position, name) VALUES ($1, 2, 'Guest')",
			[owners[0].round_id],
		);
		await client.query("SAVEPOINT downgrade");
		await assert.rejects(client.query(multiplayer.down), /Remove guest players/);
		await client.query("ROLLBACK TO SAVEPOINT downgrade");
		await client.query("DELETE FROM round_players WHERE position > 1");
		await client.query(multiplayer.down);
		assert.deepEqual((await client.query(
			"SELECT round_id, hole_number, strokes FROM round_scores ORDER BY round_id, hole_number",
		)).rows, before);
	}
	finally
	{
		await client.query("ROLLBACK");
		client.release();
		await pool.end();
	}
});
