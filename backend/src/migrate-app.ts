import { migrateApp } from "./app-migrations.js";
import { loadDatabaseConfig } from "./config.js";
import { createPool } from "./db.js";

try {
  const pool = createPool(loadDatabaseConfig().database);
  try {
    const client = await pool.connect();
    try {
      await migrateApp(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
} catch (error) {
  console.error("Application migration failed:", error);
  process.exitCode = 1;
}
