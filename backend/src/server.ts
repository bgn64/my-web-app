import { buildApp } from "./app.js";
import { createAuth } from "./auth.js";
import { registerAuthRoutes } from "./auth-routes.js";
import { registerAccountRoutes } from "./accounts/routes.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db.js";
import { createPlaidGateway } from "./plaid/client.js";
import { registerPlaidRoutes } from "./plaid/routes.js";
import { startPlaidScheduler } from "./plaid/scheduler.js";
import { registerTransactionRoutes } from "./transactions/routes.js";
import { registerBudgetRoutes } from "./budgets/routes.js";

let app: ReturnType<typeof buildApp> | undefined;

async function shutdown() {
  try {
    await app?.close();
  } catch (error) {
    app?.log.error(error);
    process.exitCode = 1;
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

try {
  const config = loadConfig();
  app = buildApp(config);
  const pool = createPool(config.database);
  app.addHook("onClose", async () => {
    await pool.end();
  });
  await pool.query("SELECT 1");
  const auth = createAuth(pool, config);
  const plaidGateway = createPlaidGateway(config.plaid);
  const stopScheduler = startPlaidScheduler(
    pool,
    plaidGateway,
    config.plaid.tokenEncryptionKey,
    config.plaid.syncIntervalMinutes,
    app.log,
  );
  app.addHook("onClose", async () => {
    await stopScheduler();
  });
  app.register(async (routes) => {
    registerAuthRoutes(routes, auth);
    registerAccountRoutes(routes, pool, auth, config.publicOrigin);
    registerPlaidRoutes(routes, pool, auth, config.publicOrigin, config.plaid, plaidGateway);
    registerTransactionRoutes(routes, pool, auth, config.publicOrigin);
    registerBudgetRoutes(routes, pool, auth, config.publicOrigin);
  });

  const port = Number(process.env.PORT ?? "8080");

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  await app.listen({ port, host: "0.0.0.0" });
} catch (error) {
  if (app) {
    app.log.error(error);
  } else {
    console.error(error);
  }
  await shutdown();
  process.exitCode = 1;
}
