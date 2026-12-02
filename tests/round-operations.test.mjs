/** Verifies authenticated round APIs and the boundary between committed writes and UI refreshes. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { CourseDetailsError } from "../server/courses/errors.ts";
import { parseId } from "../shared/parse-id.ts";

function load(file, modules)
{
	const source = readFileSync(new URL(file, import.meta.url), "utf8");
	const compiled = ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			target: ts.ScriptTarget.ES2020,
		},
	}).outputText;
	const exports = {};
	runInNewContext(compiled, {
		exports,
		require: (name) =>
		{
			assert.ok(name in modules, `Unexpected dependency: ${name}`);
			return modules[name];
		},
		console: {
			error() {},
			warn() {},
		},
	});
	return exports;
}

function operations({ session = { user: { id: "user-1" } }, query, connect, scorecard, createRound } = {})
{
	return load("../server/rounds/commands.ts", {
		"server-only": {},
		"../db": {
			getDb: () => ({ query, connect }),
		},
		"../../shared/parse-id": { parseId },
		"../accounts/queries": {
			getSession: async () => session,
		},
		"../courses/commands": {
			requireCourseScorecard: scorecard,
		},
		"../courses/errors": { CourseDetailsError },
		"./_internal/start-round": {
			createScorecardRound: createRound,
		},
		"./_internal/round-settings": {},
		"./_internal/stat-values": {},
	});
}

test("starting a round checks activity and hydrates before its transactional creation", async () =>
{
	const events = [];
	const card = {};
	const api = operations({
		query: async () =>
		{
			events.push("active");
			return { rowCount: 0 };
		},
		scorecard: async (id) =>
		{
			events.push(`course:${id}`);
			return card;
		},
		createRound: async (_db, user, selectedCard) =>
		{
			assert.equal(user, "user-1");
			assert.equal(selectedCard, card);
			events.push("create");
			return 7;
		},
	});
	const result = await api.startRound("42");

	assert.equal(result.ok, true);
	assert.equal(result.roundId, 7);
	assert.deepEqual(events, ["active", "course:42", "create"]);
});

test("score commands commit on success and roll back failed writes before releasing the connection", async () =>
{
	for (const hasWriteFailure of [false, true])
	{
		const events = [];
		const client = {
			query: async (sql) =>
			{
				const event = sql.startsWith("SELECT") ? "SELECT" : sql.startsWith("UPDATE") ? "UPDATE" : sql;
				events.push(event);

				if (hasWriteFailure && event === "UPDATE")
				{
					throw new Error("Write failed");
				}

				return { rowCount: 1 };
			},
			release: () => events.push("release"),
		};
		const api = operations({ connect: async () => client });
		const result = await api.saveScore(7, 2, 1, 4);

		assert.equal(result.ok, !hasWriteFailure);
		assert.deepEqual(events, ["BEGIN", "SELECT", "UPDATE", hasWriteFailure ? "ROLLBACK" : "COMMIT", "release"]);
	}
});

test("unauthenticated or invalid round commands do not write", async () =>
{
	const query = () => assert.fail("Rejected commands must not query");
	const unauthenticated = operations({ session: null, query });
	const invalid = operations({ query });

	assert.equal((await unauthenticated.startRound("42")).ok, false);
	assert.equal((await invalid.closeRound(0, "finish")).ok, false);
});

test("score connection failures return explicit errors", async () =>
{
	const api = operations({
		connect: async () =>
		{
			throw new Error("Connection failed");
		},
	});
	const result = await api.saveScore(7, 2, 1, 4);

	assert.equal(result.ok, false);
	assert.match(result.error, /not saved/);
});

test("round queries derive ownership from the session and reject missing sessions before database access", async () =>
{
	for (const hasSession of [false, true])
	{
		const queries = [];
		const api = load("../server/rounds/queries.ts", {
			"server-only": {},
			"../db": {
				getDb: () => ({
					query: async (sql, values) =>
					{
						queries.push({ sql, values: Array.from(values) });
						return { rows: [] };
					},
				}),
			},
			"../accounts/queries": {
				requireSession: async () =>
				{
					if (!hasSession)
					{
						throw new Error("Session expired");
					}

					return { user: { id: "signed-in-owner" } };
				},
			},
			"./_internal/round-mapper": {
				presentRound: () => assert.fail("Empty results must not need presentation"),
			},
		});

		if (!hasSession)
		{
			await assert.rejects(api.getRounds(true), /Session expired/);
			await assert.rejects(api.getRound(7), /Session expired/);
			assert.equal(queries.length, 0);
			continue;
		}

		assert.equal((await api.getRounds(true)).length, 0);
		assert.equal(await api.getRound(7), null);
		assert.deepEqual(queries.map((entry) => entry.values), [["signed-in-owner", true], ["signed-in-owner", 7]]);
		assert.ok(queries.every((entry) => /WHERE r\.user_id = \$1/.test(entry.sql)));
	}
});

test("course resource queries require a session even when called without a page or HTTP adapter", async () =>
{
	const api = load("../server/courses/queries.ts", {
		"server-only": {},
		"../db": {
			getDb: () => assert.fail("Unauthenticated reads must not connect"),
		},
		"../accounts/queries": {
			requireSession: async () =>
			{
				throw new Error("Session expired");
			},
		},
	});

	await assert.rejects(api.getCourses("", 1), /Session expired/);
});

test("actions refresh only successful commands and report refresh failures without repeating committed writes", async () =>
{
	for (const outcome of ["success", "rejected", "refresh-failed"])
	{
		const events = [];
		const result = outcome === "rejected" ? { ok: false, error: "Not available" } : { ok: true, roundId: 7 };
		const command = async () =>
		{
			events.push("command");
			return result;
		};
		const actions = load("../app/(app)/actions.ts", {
			"next/cache": {
				revalidatePath: (path) =>
				{
					events.push(path);

					if (outcome === "refresh-failed")
					{
						throw new Error("Refresh failed");
					}
				},
			},
			"../../server/rounds/commands": {
				startRound: command,
				saveScore: command,
				saveRoundSettings: command,
				saveStatValue: command,
				closeRound: command,
			},
		});
		const calls = [
			() => actions.startRound("42"),
			() => actions.saveScore(7, 2, 1, 4),
			() => actions.saveRoundSettings(7, {}),
			() => actions.saveStatValue(7, 2, 3, 1, 0),
			() => actions.closeRound(7, "finish"),
		];

		for (const call of calls)
		{
			events.length = 0;
			const response = await call();

			if (outcome === "refresh-failed")
			{
				assert.equal(response.ok, false);
				assert.match(response.error, /(?:saved|started|closed), but the page could not refresh/);
				assert.deepEqual(events, ["command", "/play"]);
				continue;
			}

			assert.equal(response, result);
			assert.deepEqual(events, outcome === "rejected" ? ["command"] :
				["command", "/play", "/rounds", "/rounds/7", "/rounds/7/scorecard", "/rounds/7/settings"]);
		}
	}
});
