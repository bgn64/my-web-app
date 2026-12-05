import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { getMigrations } from "better-auth/db/migration";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { registerAuthRoutes } from "../src/auth-routes.js";
import { createPool } from "../src/db.js";

test("persistent username/password authentication", async (t) => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, "Set TEST_DATABASE_URL to a dedicated PostgreSQL database ending in _test. See README.");
  assert.match(new URL(connectionString).pathname, /\/[a-zA-Z0-9_]+_test$/, "Refusing to use a database whose name does not end in _test.");

  const pool = createPool({ connectionString });
  const app = buildApp();
  app.log.level = "silent";
  const prefix = `test_${randomBytes(8).toString("hex")}`;
  const email = `${prefix}@example.com`;
  const password = "A sufficiently long test password";
  const origin = "http://localhost:3000";
  const authConfig = {
    publicOrigin: origin,
    secret: randomBytes(32).toString("hex"),
  };
  const auth = createAuth(pool, authConfig);
  registerAuthRoutes(app, auth);
  t.after(async () => {
    try {
      await app.close();
      await pool.query('DELETE FROM "user" WHERE email = $1 OR email = $2', [email, `other_${email}`]);
    } finally {
      await pool.end();
    }
  });

  const migration = await getMigrations(auth.options);
  await migration.runMigrations();
  const repeatedMigration = await getMigrations(auth.options);
  assert.equal(repeatedMigration.toBeCreated.length, 0);
  assert.equal(repeatedMigration.toBeAdded.length, 0);
  assert.equal(repeatedMigration.toBeAddedIndexes.length, 0);

  const request = (options: InjectOptions) => app.inject({
    ...options,
    headers: { origin, ...options.headers },
  });
  const signup = (body: Record<string, unknown>) => request({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: { name: prefix, username: prefix, email, password, ...body },
  });
  const cookieHeaders = (response: LightMyRequestResponse) => {
    const header = response.headers["set-cookie"];
    assert.ok(header, "Expected authentication cookies");
    return Array.isArray(header) ? header : [header];
  };
  const cookieJar = (response: LightMyRequestResponse) =>
    cookieHeaders(response).map((header) => header.split(";")[0]).join("; ");
  let cookie = "";
  let userId = "";

  await t.test("registration requires a valid username and password", async () => {
    for (const body of [
      { username: undefined },
      { username: "ab" },
      { username: "invalid username" },
      { password: "short" },
      { password: "a".repeat(129) },
    ]) {
      const response = await signup(body);
      assert.equal(response.statusCode, 400, response.body);
    }
  });

  await t.test("registration signs in without verification and uses username as name", async () => {
    const response = await signup({ username: prefix.toUpperCase(), name: "Ignored display name" });
    assert.equal(response.statusCode, 200, response.body);
    const data = response.json();
    userId = data.user.id;
    assert.equal(data.user.username, prefix);
    assert.equal(data.user.name, prefix.toUpperCase());
    assert.equal(data.user.emailVerified, false);
    assert.equal(response.headers["cache-control"], "no-store");
    const sessionCookie = cookieHeaders(response).find((value) => value.startsWith("better-auth.session_token="));
    assert.ok(sessionCookie);
    assert.match(sessionCookie, /HttpOnly/i);
    assert.match(sessionCookie, /SameSite=Lax/i);
    assert.doesNotMatch(sessionCookie, /;\s*(?:Domain=|Secure(?:;|$))/i);
    cookie = cookieJar(response);
    const account = await pool.query<{ password: string }>('SELECT password FROM "account" WHERE "userId" = $1', [userId]);
    assert.equal(account.rowCount, 1);
    assert.notEqual(account.rows[0].password, password);
  });

  await t.test("duplicate email and case-equivalent usernames are rejected", async () => {
    const duplicateEmail = await signup({ username: `${prefix}_other` });
    assert.equal(duplicateEmail.statusCode, 422, duplicateEmail.body);
    const duplicateUsername = await signup({ email: `other_${email}`, username: prefix.toUpperCase() });
    assert.equal(duplicateUsername.statusCode, 400, duplicateUsername.body);
  });

  await t.test("session lookup and /api/me return the same user, without sensitive fields", async () => {
    const session = await request({ method: "GET", url: "/api/auth/get-session", headers: { cookie } });
    assert.equal(session.statusCode, 200, session.body);
    assert.equal(session.json().user.id, userId);
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 200, me.body);
    assert.deepEqual(me.json(), { user: { id: userId, email, username: prefix } });
    assert.equal(me.headers["cache-control"], "no-store");
  });

  await t.test("protected requests refresh an aging session and forward its cookie", async () => {
    await pool.query('UPDATE "session" SET "expiresAt" = $1, "updatedAt" = $2 WHERE "userId" = $3', [
      new Date(Date.now() + 4 * 86_400_000),
      new Date(Date.now() - 2 * 86_400_000),
      userId,
    ]);
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 200, me.body);
    assert.ok(cookieHeaders(me).some((value) => value.startsWith("better-auth.session_token=")));
    const refreshed = await pool.query<{ expiresAt: Date }>(
      'SELECT "expiresAt" FROM "session" WHERE "userId" = $1', [userId],
    );
    assert.ok(refreshed.rows[0].expiresAt.getTime() > Date.now() + 6 * 86_400_000);
  });

  await t.test("database failures are server errors, not signed-out responses", async () => {
    const unavailablePool = createPool({
      host: "127.0.0.1", port: 1, connectionTimeoutMillis: 100,
    });
    const unavailableApp = buildApp();
    unavailableApp.log.level = "silent";
    registerAuthRoutes(unavailableApp, createAuth(unavailablePool, authConfig));
    try {
      const response = await unavailableApp.inject({
        method: "GET", url: "/api/me", headers: { cookie },
      });
      assert.equal(response.statusCode, 500, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
    } finally {
      await unavailableApp.close();
      await unavailablePool.end();
    }
  });

  await t.test("missing or tampered sessions are unauthorized", async () => {
    for (const invalidCookie of ["", "better-auth.session_token=invalid.signature"]) {
      const me = await request({ method: "GET", url: "/api/me", headers: { cookie: invalidCookie } });
      assert.equal(me.statusCode, 401, me.body);
      assert.deepEqual(me.json(), { error: "Unauthorized" });
    }
    const session = await request({ method: "GET", url: "/api/auth/get-session" });
    assert.equal(session.statusCode, 200, session.body);
    assert.equal(session.json(), null);
  });

  await t.test("untrusted origins cannot mutate the session", async () => {
    const response = await request({
      method: "POST",
      url: "/api/auth/sign-out",
      headers: { cookie, origin: "https://untrusted.example" },
      payload: {},
    });
    assert.equal(response.statusCode, 403, response.body);
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 200, me.body);
  });

  await t.test("logout expires cookies and invalidates the old session", async () => {
    const response = await request({
      method: "POST", url: "/api/auth/sign-out", headers: { cookie }, payload: {},
    });
    assert.equal(response.statusCode, 200, response.body);
    const headers = cookieHeaders(response);
    assert.ok(headers.length > 1, "The adapter must preserve multiple Set-Cookie headers");
    assert.ok(headers.some((value) => /session_token=.*Max-Age=0/i.test(value)));
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 401, me.body);
  });

  await t.test("incorrect password fails and case-insensitive username login succeeds", async () => {
    const login = (value: string) => request({
      method: "POST",
      url: "/api/auth/sign-in/username",
      payload: { username: prefix.toUpperCase(), password: value },
    });
    const invalid = await login("Incorrect password");
    assert.equal(invalid.statusCode, 401, invalid.body);
    const valid = await login(password);
    assert.equal(valid.statusCode, 200, valid.body);
    cookie = cookieJar(valid);
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 200, me.body);
  });

  await t.test("expired database sessions cannot access /api/me", async () => {
    await pool.query('UPDATE "session" SET "expiresAt" = $1 WHERE "userId" = $2', [
      new Date(Date.now() - 60_000), userId,
    ]);
    const me = await request({ method: "GET", url: "/api/me", headers: { cookie } });
    assert.equal(me.statusCode, 401, me.body);
  });

  await t.test("HTTPS auth uses Secure, HttpOnly session cookies", async () => {
    const secureApp = buildApp();
    secureApp.log.level = "silent";
    registerAuthRoutes(secureApp, createAuth(pool, { ...authConfig, publicOrigin: "https://app.example.com" }));
    try {
      const response = await secureApp.inject({
        method: "POST",
        url: "/api/auth/sign-in/username",
        headers: { origin: "https://app.example.com" },
        payload: { username: prefix, password },
      });
      assert.equal(response.statusCode, 200, response.body);
      const header = cookieHeaders(response).find((value) => value.startsWith("__Secure-better-auth.session_token="));
      assert.ok(header);
      assert.match(header, /;\s*Secure(?:;|$)/i);
      assert.match(header, /;\s*HttpOnly(?:;|$)/i);
    } finally {
      await secureApp.close();
    }
  });
});
