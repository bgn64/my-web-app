import { randomBytes } from "node:crypto";
import { getMigrations } from "better-auth/db/migration";
import { createAuth } from "../src/auth.js";
import { migrateApp } from "../src/app-migrations.js";
import { createTestPool } from "./database.js";

const pool = createTestPool();
try {
  const auth = createAuth(pool, {
    secret: randomBytes(32).toString("hex"),
    publicOrigin: "http://localhost:3000",
  });
  await (await getMigrations(auth.options)).runMigrations();
  const client = await pool.connect();
  try {
    await migrateApp(client);
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
