/** Owns PostgreSQL connectivity for application resources and the Better Auth adapter. */

import "server-only";
import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
	postgresPool?: Pool;
};

/** Preserves Better Auth's eager pool creation without requiring build-time database settings. */
export function createAuthPool(): Pool
{
	return new Pool();
}

/** Reuses a single pool across development reloads. */
export function getDb()
{
	if (!globalForDb.postgresPool)
	{
		for (const name of [
			"PGHOST",
			"PGDATABASE",
			"PGUSER",
			"PGPASSWORD",
		])
		{
			if (!process.env[name])
			{
				throw new Error(`Missing database environment variable: ${name}`);
			}
		}

		const pool = new Pool();

		pool.on("error", (error) =>
		{
			console.error("Unexpected PostgreSQL pool error:", error);
		});

		globalForDb.postgresPool = pool;
	}

	return globalForDb.postgresPool;
}
