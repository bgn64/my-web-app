import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import type { InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { registerAuthRoutes } from "../src/auth-routes.js";
import { registerAccountRoutes } from "../src/accounts/routes.js";
import { registerBudgetRoutes } from "../src/budgets/routes.js";
import type { PlaidConfig } from "../src/config.js";
import type { PlaidGateway } from "../src/plaid/client.js";
import { registerPlaidRoutes } from "../src/plaid/routes.js";
import { registerTransactionRoutes } from "../src/transactions/routes.js";
import { createTestPool } from "./database.js";

export function createFakePlaid(): PlaidGateway {
  return {
    async createLinkToken(userId) {
      return { linkToken: `link-sandbox-${userId}`, expiration: new Date(Date.now() + 3_600_000).toISOString() };
    },
    async exchangePublicToken(publicToken) {
      return {
        accessToken: `access-${publicToken}`,
        itemId: `item-${publicToken}`,
        institutionId: "ins_1",
        institutionName: "Test Bank",
        accounts: [{ accountId: "plaid-account-1", name: "Checking", currency: "USD" }],
      };
    },
    async syncTransactions() {
      return { added: [], modified: [], removed: [], accounts: [], nextCursor: "cursor-1", hasMore: false };
    },
    async removeItem() {},
  };
}

export async function setupResourceTests(t: TestContext, plaidGateway?: PlaidGateway) {
  const pool = createTestPool();
  const app = buildApp();
  app.log.level = "silent";
  const origin = "http://localhost:3000";
  const auth = createAuth(pool, { publicOrigin: origin, secret: randomBytes(32).toString("hex") });
  registerAuthRoutes(app, auth);
  registerAccountRoutes(app, pool, auth, origin);
  registerTransactionRoutes(app, pool, auth, origin);
  registerBudgetRoutes(app, pool, auth, origin);
  const plaidConfig: PlaidConfig = {
    clientId: "test-client",
    secret: "test-secret",
    environment: "sandbox",
    countryCodes: ["US"],
    tokenEncryptionKey: randomBytes(32),
    syncIntervalMinutes: 60,
    clientName: "Test App",
  };
  if (plaidGateway) registerPlaidRoutes(app, pool, auth, origin, plaidConfig, plaidGateway);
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
  const accounts: { cookie: string; id: string; accountId: string; accountName: string }[] = [];
  for (const [index, email] of emails.entries()) {
    const response = await app.inject({
      method: "POST", url: "/api/auth/sign-up/email", headers: { origin },
      payload: { email, username: `${prefix}_${index}`, name: prefix, password: "Temporary budget test password" },
    });
    assert.equal(response.statusCode, 200, response.body);
    const header = response.headers["set-cookie"];
    assert.ok(header, "Expected authentication cookies");
    const cookie = (Array.isArray(header) ? header : [header]).map((value) => value.split(";")[0]).join("; ");
    const userId = response.json<{ user: { id: string } }>().user.id;
    const accountName = `Account ${index}`;
    const account = await app.inject({
      method: "POST", url: "/api/accounts", headers: { origin, cookie },
      payload: { name: accountName },
    });
    assert.equal(account.statusCode, 201, account.body);
    accounts.push({
      cookie,
      id: userId,
      accountId: account.json<{ account: { id: string } }>().account.id,
      accountName,
    });
  }
  const request = (options: InjectOptions, cookie = accounts[0].cookie) => app.inject({
    ...options, headers: { origin, cookie, ...options.headers },
  });
  return { app, pool, origin, accounts, request, plaidConfig };
}

