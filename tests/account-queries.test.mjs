/** Verifies that account queries expose only the application identity and preserve authentication failures. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../server/accounts/queries.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
	compilerOptions: {
		module: ts.ModuleKind.CommonJS,
		target: ts.ScriptTarget.ES2020,
	},
}).outputText;

function accountQueries(lookup)
{
	const requestHeaders = new Headers({ cookie: "test-session" });
	const modules = {
		"server-only": {},
		"next/headers": {
			headers: async () => requestHeaders,
		},
		"./auth": {
			auth: {
				api: {
					getSession: ({ headers }) =>
					{
						assert.equal(headers, requestHeaders);
						return lookup();
					},
				},
			},
		},
	};
	const exports = {};
	runInNewContext(compiled, {
		exports,
		require: (name) =>
		{
			assert.ok(name in modules, `Unexpected dependency: ${name}`);
			return modules[name];
		},
	});
	return exports;
}

test("account queries project only the public identity, excluding provider session and user metadata", async () =>
{
	const raw = {
		session: {
			id: "provider-session",
			token: "test-token",
		},
		user: {
			id: "account-1",
			name: "Test Golfer",
			email: "golfer@example.test",
			emailVerified: true,
			image: null,
			createdAt: new Date(),
		},
	};
	const queries = accountQueries(async () => raw);

	for (const result of [await queries.getSession(), await queries.requireSession()])
	{
		assert.deepEqual(Object.keys(result), ["user"]);
		assert.deepEqual(Object.keys(result.user), ["id", "name", "email"]);
		assert.equal(result.user.id, raw.user.id);
		assert.equal(result.user.name, raw.user.name);
		assert.equal(result.user.email, raw.user.email);
		assert.notEqual(result.user, raw.user);
	}
});

test("signed-out account queries return null or an explicit session-expiry error", async () =>
{
	const queries = accountQueries(async () => null);

	assert.equal(await queries.getSession(), null);
	await assert.rejects(queries.requireSession(), /session has expired/);
});

test("provider failures propagate instead of becoming signed-out results", async () =>
{
	const failure = new Error("Provider lookup failed");
	const queries = accountQueries(async () =>
	{
		throw failure;
	});

	await assert.rejects(queries.getSession(), (error) => error === failure);
	await assert.rejects(queries.requireSession(), (error) => error === failure);
});
