/** Exports feedback for operators with database access; no application session is used. */

import { pathToFileURL } from "node:url";
import pg from "pg";

function escapeControlCharacters(text)
{
	return Array.from(text, (character) =>
	{
		const code = character.codePointAt(0);
		const isControl = code < 32 || (code >= 127 && code <= 159);
		const isDirectional = code === 0x061c || (code >= 0x200e && code <= 0x200f) ||
			(code >= 0x2028 && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);

		return isControl || isDirectional ? `\\u${code.toString(16).padStart(4, "0")}` : character;
	}).join("");
}

export async function dumpFeedback(db, write)
{
	const { rows } = await db.query(
		`SELECT f.id, f.submitted_at, f.message, f.user_id, u.name, u.email
		 FROM feedback f LEFT JOIN "user" u ON u.id = f.user_id
		 ORDER BY f.submitted_at DESC, f.id DESC`,
	);

	if (rows.length === 0)
	{
		write("No feedback found.\n");
		return;
	}

	for (const { id, submitted_at, message, user_id, name, email } of rows)
	{
		const account = user_id === null ? "  Account deleted" : [
			`  User ID: ${escapeControlCharacters(user_id)}`,
			`  Name: ${escapeControlCharacters(name)}`,
			`  Email: ${escapeControlCharacters(email)}`,
		].join("\n");
		const body = message.split(/\r\n?|\n/).map((line) => `  ${escapeControlCharacters(line)}`).join("\n");
		write(`Feedback #${id} | ${submitted_at.toISOString()}\n${account}\n  Message:\n${body}\n\n`);
	}
}

async function main()
{
	for (const key of ["PGHOST", "PGDATABASE", "PGUSER", "PGPASSWORD"])
	{
		if (!process.env[key])
		{
			throw new Error(`Missing database environment variable: ${key}`);
		}
	}

	const pool = new pg.Pool();

	try
	{
		await dumpFeedback(pool, (text) => process.stdout.write(text));
	}
	finally
	{
		await pool.end();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
{
	main().catch((error) =>
	{
		console.error("Could not dump feedback:", error.message);
		process.exitCode = 1;
	});
}
