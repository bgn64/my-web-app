import { buildApp } from "./app.js";
import { createAuth } from "./auth.js";
import { registerAuthRoutes } from "./auth-routes.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";

const app = buildApp();

async function shutdown() {
  try {
    await app.close();
  } catch (error) {
    app.log.error(error);
    process.exitCode = 1;
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

try {
  const config = loadConfig();
  const pool = createPool(config.database);
  app.addHook("onClose", async () => {
    await pool.end();
  });
  await pool.query("SELECT 1");
  registerAuthRoutes(app, createAuth(pool, config));

  const port = Number(process.env.PORT ?? "8080");

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  await app.listen({ port, host: "0.0.0.0" });
} catch (error) {
  app.log.error(error);
  await shutdown();
  process.exitCode = 1;
}
