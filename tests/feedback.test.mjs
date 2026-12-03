/** Exercises feedback validation, authenticated writes, account deletion, and operator export. */

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import pg from "pg";
import ts from "typescript";
import { parseFeedbackMessage } from "../shared/feedback/message.ts";
import { getFeedbackReturnPath } from "../app/(app)/feedback/return-path.ts";
import { dumpFeedback } from "../scripts/dump-feedback.mjs";

const commandSource = readFileSync(new URL("../server/feedback/commands.ts", import.meta.url), "utf8");
const compiledCommand = ts.transpileModule(commandSource, {
	compilerOptions: {
		module: ts.ModuleKind.CommonJS,
		target: ts.ScriptTarget.ES2020,
	},
}).outputText;

function feedbackCommand(getSession, db)
{
	const exports = {};
	const modules = {
		"server-only": {},
		"../accounts/queries": { getSession },
		"../db": { getDb: () => db },
		"../../shared/feedback/message": { parseFeedbackMessage },
	};

	runInNewContext(compiledCommand, {
		exports,
		console,
		require: (name) =>
		{
			assert.ok(name in modules, `Unexpected dependency: ${name}`);
			return modules[name];
		},
	});

	return exports.sendFeedback;
}

test("feedback normalizes outer whitespace and line endings and limits Unicode code points", () =>
{
	assert.equal(parseFeedbackMessage("  First line\r\nSecond line  ").message, "First line\nSecond line");

	for (const input of ["\n\t\u00a0", "text\0text", null, { message: "not text" }])
	{
		assert.ok(parseFeedbackMessage(input).error);
	}

	const boundary = "\u{1f3cc}".repeat(2_000);
	assert.equal(parseFeedbackMessage(boundary).message, boundary);
	assert.match(parseFeedbackMessage(`${boundary}!`).error, /2,000/);
});

test("feedback returns to existing authenticated routes and preserves the query only for valid paths", () =>
{
	assert.equal(getFeedbackReturnPath("/rounds/42/scorecard?hole=9"), "/rounds/42/scorecard?hole=9");
	assert.equal(getFeedbackReturnPath("/play/courses?q=two+words&page=3"), "/play/courses?q=two+words&page=3");

	for (const target of [null, "//example.test", "https://example.test", "/\\example.test", "/play/%2e%2e",
		"/rounds/12/delete", "/feedback", "/play\n", "/api/auth"])
	{
		assert.equal(getFeedbackReturnPath(target), "/play");
	}
});

test("the submission command does not write without a valid message and request session", async () =>
{
	const calls = [];
	const db = {
		query: async (_sql, values) => calls.push(values),
	};
	const authenticated = feedbackCommand(async () => ({ user: { id: "request-user" } }), db);
	const signedOut = feedbackCommand(async () => null, db);
	assert.match((await signedOut("Not authenticated")).error, /sign in/i);
	assert.match((await authenticated(" ")).error, /enter your feedback/i);
	assert.deepEqual(calls, []);
	assert.equal((await authenticated("  Signed in  ")).ok, true);
	assert.deepEqual(Array.from(calls[0]), ["request-user", "Signed in"]);
});

function migration(name)
{
	return readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8").split("-- Down Migration");
}

test("feedback export is newest-first, preserves multiline text, and omits deleted account details", {
	skip: process.env.FAIRWAY_TEST_DB !== "1",
}, async () =>
{
	const pool = new pg.Pool();
	const client = await pool.connect();
	const schema = `feedback_${randomUUID().replaceAll("-", "")}`;
	const [up, down] = migration("1793745600005-create-feedback");
	const output = [];
	const write = (text) => output.push(text);

	try
	{
		await client.query("BEGIN");
		await client.query(`CREATE SCHEMA "${schema}"`);
		await client.query(`SET LOCAL search_path TO "${schema}"`);
		await client.query(migration("1793745600001-create-auth")[0]);
		await client.query(up);
		await dumpFeedback(client, write);
		assert.deepEqual(output.splice(0), ["No feedback found.\n"]);

		await client.query(`INSERT INTO "user" (id, name, email) VALUES
			('deleted', 'Deleted Account', 'deleted@example.test'),
			('active', $1, 'active@example.test')`, ["Active\nGolfer"]);
		const submit = (id) => feedbackCommand(async () => ({ user: { id } }), client);
		assert.equal((await submit("deleted")("Earlier feedback")).ok, true);
		assert.equal((await submit("active")("First line\nSecond line\x1b")).ok, true);
		await client.query(`DELETE FROM "user" WHERE id = 'deleted'`);
		await client.query("UPDATE feedback SET submitted_at = '2026-01-02T03:04:05Z'");
		await dumpFeedback(client, write);

		assert.equal(output.join(""), [
			"Feedback #2 | 2026-01-02T03:04:05.000Z",
			"  User ID: active",
			"  Name: Active\\u000aGolfer",
			"  Email: active@example.test",
			"  Message:",
			"  First line",
			"  Second line\\u001b",
			"",
			"Feedback #1 | 2026-01-02T03:04:05.000Z",
			"  Account deleted",
			"  Message:",
			"  Earlier feedback",
			"",
			"",
		].join("\n"));

		await client.query("SAVEPOINT invalid_feedback");
		await assert.rejects(client.query("INSERT INTO feedback (message) VALUES ($1)", [" \t\n"]), { code: "23514" });
		await client.query("ROLLBACK TO SAVEPOINT invalid_feedback");
		await client.query(down);
		assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM \"user\"")).rows[0].count, 1);
	}
	finally
	{
		await client.query("ROLLBACK");
		client.release();
		await pool.end();
	}
});
