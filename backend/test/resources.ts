import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { registerAuthRoutes } from "../src/auth-routes.js";
import { registerBudgetRoutes } from "../src/budgets/routes.js";
import { registerTransactionRoutes } from "../src/transactions/routes.js";
import { createTestPool } from "./database.js";

export async function setupResourceTests(t: TestContext) {
  const pool = createTestPool();
  const app = buildApp();
  app.log.level = "silent";
  const origin = "http://localhost:3000";
  const auth = createAuth(pool, { publicOrigin: origin, secret: randomBytes(32).toString("hex") });
  registerAuthRoutes(app, auth);
  registerTransactionRoutes(app, pool, auth, origin);
  registerBudgetRoutes(app, pool, auth, origin);
  const prefix = `budget_${randomBytes(6).toString("hex")}`;
  const emails = [`${prefix}@example.com`, `${prefix}_other@example.com`];
  t.after(async () => {
    try {
      await app.close();
      await pool.query('DELETE FROM "user" WHERE email = ANY($1::text[])', [emails]);
    } finally {
      await pool.end();
    }
  });
  const accounts: { cookie: string; id: string }[] = [];
  for (const [index, email] of emails.entries()) {
    const response = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email", headers: { origin },
      payload: { email, username: `${prefix}_${index}`, name: prefix, password: "Temporary budget test password" },
    });
    assert.equal(response.statusCode, 200, response.body);
    const header = response.headers["set-cookie"];
    assert.ok(header, "Expected authentication cookies");
    accounts.push({
      cookie: (Array.isArray(header) ? header : [header]).map((value) => value.split(";")[0]).join("; "),
      id: response.json<{ user: { id: string } }>().user.id,
    });
  }
  const request = (options: InjectOptions, cookie = accounts[0].cookie) => app.inject({
    ...options, headers: { origin, cookie, ...options.headers },
  });
  return { app, pool, origin, accounts, request };
}
