import { migrateApp } from "./app-migrations.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";

try {
  const pool = createPool(loadConfig().database);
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
