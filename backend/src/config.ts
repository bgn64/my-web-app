import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

function parseDatabaseConfig() {
  const required = (name: string) => {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} is required. See backend/.env.example.`);
    }
    return value;
  };

  const pgPort = Number(process.env.PGPORT ?? "5432");
  if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535) {
    throw new Error("PGPORT must be an integer between 1 and 65535.");
  }

  return {
    host: required("PGHOST"),
    port: pgPort,
    database: required("PGDATABASE"),
    user: required("PGUSER"),
    password: required("PGPASSWORD"),
    connectionTimeoutMillis: 5000,
  };
}

export function loadDatabaseConfig() {
  if (existsSync(".env")) {
    loadEnvFile(".env");
  }
  return { database: parseDatabaseConfig() };
}

export function loadConfig() {
  if (existsSync(".env")) {
    loadEnvFile(".env");
  }

  const required = (name: string) => {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} is required. See backend/.env.example.`);
    }
    return value;
  };

  const secret = required("BETTER_AUTH_SECRET");
  if (secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
  }

  const url = new URL(required("BETTER_AUTH_URL"));
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error("BETTER_AUTH_URL must be an HTTPS origin (HTTP is allowed only on localhost).");
  }

  const database = parseDatabaseConfig();

  const plaidEnv = process.env.PLAID_ENV ?? "sandbox";
  if (!["sandbox", "development", "production"].includes(plaidEnv)) {
    throw new Error("PLAID_ENV must be sandbox, development, or production.");
  }

  const plaidKey = required("PLAID_TOKEN_ENCRYPTION_KEY");
  if (!/^[0-9a-fA-F]{64}$/.test(plaidKey)) {
    throw new Error("PLAID_TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes).");
  }

  const countryCodes = (process.env.PLAID_COUNTRY_CODES ?? "US")
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  if (!countryCodes.length || countryCodes.some((code) => !/^[A-Z]{2}$/.test(code))) {
    throw new Error("PLAID_COUNTRY_CODES must be a comma-separated list of ISO country codes.");
  }

  const syncMinutes = Number(process.env.PLAID_SYNC_INTERVAL_MINUTES ?? "60");
  if (!Number.isInteger(syncMinutes) || syncMinutes < 1 || syncMinutes > 1440) {
    throw new Error("PLAID_SYNC_INTERVAL_MINUTES must be an integer between 1 and 1440.");
  }

  return {
    secret,
    publicOrigin: url.origin,
    enableSwaggerUi: process.env.ENABLE_SWAGGER_UI === "true",
    database,
    plaid: {
      clientId: required("PLAID_CLIENT_ID"),
      secret: required("PLAID_SECRET"),
      environment: plaidEnv as "sandbox" | "development" | "production",
      countryCodes,
      tokenEncryptionKey: Buffer.from(plaidKey, "hex"),
      syncIntervalMinutes: syncMinutes,
      clientName: process.env.PLAID_CLIENT_NAME ?? "Web App",
    },
  };
}

export type AuthConfig = Pick<ReturnType<typeof loadConfig>, "secret" | "publicOrigin">;
export type PlaidConfig = ReturnType<typeof loadConfig>["plaid"];

