import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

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

  const pgPort = Number(process.env.PGPORT ?? "5432");
  if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535) {
    throw new Error("PGPORT must be an integer between 1 and 65535.");
  }

  return {
    secret,
    publicOrigin: url.origin,
    enableSwaggerUi: process.env.ENABLE_SWAGGER_UI === "true",
    database: {
      host: required("PGHOST"),
      port: pgPort,
      database: required("PGDATABASE"),
      user: required("PGUSER"),
      password: required("PGPASSWORD"),
      connectionTimeoutMillis: 5000,
    },
  };
}

export type AuthConfig = Pick<ReturnType<typeof loadConfig>, "secret" | "publicOrigin">;
