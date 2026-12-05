import { fileURLToPath } from "node:url";
import { runner } from "node-pg-migrate";
import type { PoolClient } from "pg";

export function migrateApp(client: PoolClient) {
  return runner({
    dbClient: client,
    dir: fileURLToPath(new URL("../migrations/", import.meta.url)),
    migrationsTable: "app_migrations",
    direction: "up",
    checkOrder: true,
    singleTransaction: true,
  });
}
