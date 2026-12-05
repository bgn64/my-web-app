import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { username } from "better-auth/plugins";
import type { Pool } from "pg";
import type { AuthConfig } from "./config.js";

export function createAuth(pool: Pool, config: AuthConfig) {
  return betterAuth({
    database: pool,
    secret: config.secret,
    baseURL: config.publicOrigin,
    trustedOrigins: [config.publicOrigin],
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      requireEmailVerification: false,
    },
    plugins: [username()],
    rateLimit: { enabled: false },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: config.publicOrigin.startsWith("https:"),
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") {
          return;
        }
        if (typeof ctx.body?.username !== "string" || !ctx.body.username.trim()) {
          throw new APIError("BAD_REQUEST", { message: "Username is required." });
        }
        return {
          context: {
            ...ctx,
            body: { ...ctx.body, name: ctx.body.username },
          },
        };
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
