import { Pool, type PoolConfig } from "pg";

export function createPool(config: PoolConfig) {
  const pool = new Pool(config);
  pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", error);
  });
  return pool;
}
