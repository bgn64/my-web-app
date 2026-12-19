import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { configureResourceRoutes, uuidSchema } from "../resource-routes.js";
import { addAccount, listAccounts, removeAccount } from "./queries.js";

const accountSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "name", "source", "currency"],
  properties: {
    id: uuidSchema,
    name: { type: "string" },
    source: { type: "string", enum: ["manual", "plaid"] },
    currency: { type: "string", const: "USD" },
  },
};

export function registerAccountRoutes(
  app: FastifyInstance,
  pool: Pool,
  auth: Auth,
  publicOrigin: string,
) {
  app.register(async (routes) => {
    configureResourceRoutes(routes, auth, publicOrigin);

    routes.get("/api/accounts", {
      schema: {
        response: {
          200: {
            type: "object",
            required: ["accounts"],
            properties: { accounts: { type: "array", items: accountSchema } },
          },
        },
      },
    }, async (request) => ({ accounts: await listAccounts(pool, request.userId) }));

    routes.post<{ Body: { name: string } }>("/api/accounts", {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name"],
          properties: { name: { type: "string", minLength: 1, maxLength: 200, pattern: "\\S" } },
        },
        response: {
          201: {
            type: "object",
            required: ["account"],
            properties: { account: accountSchema },
          },
        },
      },
    }, async (request, reply) => reply.code(201).send({
      account: await addAccount(pool, request.userId, request.body.name),
    }));

    routes.delete<{ Params: { id: string } }>("/api/accounts/:id", {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuidSchema } },
      },
    }, async (request, reply) => {
      if (!await removeAccount(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Manual account not found" });
      }
      return reply.code(204).send();
    });
  });
}
