import assert from "node:assert/strict";
import { createPool } from "../src/db.js";

export function createTestPool() {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, "Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test. See README.");
  assert.match(new URL(connectionString).pathname, /\/[a-zA-Z0-9_]+_test$/, "Refusing to use a database whose name does not end in _test.");
  return createPool({ connectionString });
}
