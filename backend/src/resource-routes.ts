import { Ajv } from "ajv";
import type { FastifyInstance } from "fastify";
import type { Auth } from "./auth.js";
import { requireSession } from "./auth-routes.js";

declare module "fastify" {
  interface FastifyRequest {
    userId: string;
  }
}

export const uuidSchema = {
  type: "string",
  pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
};

export function configureResourceRoutes(routes: FastifyInstance, auth: Auth, publicOrigin: string) {
  const validator = new Ajv({ coerceTypes: false, removeAdditional: false, allErrors: false });
  routes.setValidatorCompiler(({ schema }) => validator.compile(schema));
  routes.decorateRequest("userId", "");
  routes.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const session = await requireSession(auth, request, reply);
    if (!session) {
      return reply;
    }
    request.userId = session.user.id;
    if (request.method === "POST" || request.method === "DELETE" || request.method === "PATCH") {
      const origin = request.headers.origin;
      if (
        (origin !== undefined && origin !== publicOrigin) ||
        request.headers["sec-fetch-site"] === "cross-site"
      ) {
        return reply.code(403).send({ error: "Forbidden" });
      }
    }
  });
  return validator;
}
