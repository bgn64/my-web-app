import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import type { PlaidConfig } from "../config.js";
import { configureResourceRoutes, uuidSchema } from "../resource-routes.js";
import { PlaidGatewayError, type PlaidGateway } from "./client.js";
import {
  exchangeAndStore,
  getConnection,
  listConnections,
  PlaidConnectionChangedError,
  PlaidSyncConflictError,
  removeConnection,
  syncConnection,
} from "./queries.js";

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

const connectionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "institutionId", "institutionName", "lastSyncedAt", "nextDueAt", "lastError", "createdAt", "accounts"],
  properties: {
    id: uuidSchema,
    institutionId: { type: ["string", "null"] },
    institutionName: { type: ["string", "null"] },
    lastSyncedAt: { type: ["string", "null"] },
    nextDueAt: { type: "string" },
    lastError: { type: ["string", "null"] },
    createdAt: { type: "string" },
    accounts: { type: "array", items: accountSchema },
  },
};

const syncSummarySchema = {
  type: "object",
  additionalProperties: false,
  required: ["inserted", "updated", "removed", "skipped", "warnings"],
  properties: {
    inserted: { type: "integer" },
    updated: { type: "integer" },
    removed: { type: "integer" },
    skipped: { type: "integer" },
    warnings: { type: "array", items: { type: "string" } },
  },
};

export function registerPlaidRoutes(
  app: FastifyInstance,
  pool: Pool,
  auth: Auth,
  publicOrigin: string,
  config: PlaidConfig,
  gateway: PlaidGateway,
) {
  app.register(async (routes) => {
    configureResourceRoutes(routes, auth, publicOrigin);

    routes.post("/api/plaid/link-token", {
      schema: {
        response: {
          502: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
          200: {
            type: "object",
            required: ["linkToken", "expiration"],
            properties: {
              linkToken: { type: "string" },
              expiration: { type: "string" },
            },
          },
        },
      },
    }, async (request, reply) => {
      try {
        return await gateway.createLinkToken(request.userId);
      } catch (error) {
        if (error instanceof PlaidGatewayError) {
          return reply.code(502).send({ error: error.message });
        }
        throw error;
      }
    });

    routes.post<{ Body: { publicToken: string } }>("/api/plaid/exchange", {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["publicToken"],
          properties: { publicToken: { type: "string", minLength: 1, maxLength: 4096 } },
        },
        response: {
          409: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
          400: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
          201: {
            type: "object",
            required: ["connection", "accounts", "sync", "warning"],
            properties: {
              connection: connectionSchema,
              accounts: { type: "array", items: accountSchema },
              sync: { anyOf: [syncSummarySchema, { type: "null" }] },
              warning: { type: ["string", "null"] },
            },
          },
        },
      },
    }, async (request, reply) => {
      try {
        const result = await exchangeAndStore(
          pool,
          request.userId,
          request.body.publicToken,
          gateway,
          config.tokenEncryptionKey,
        );
        if (result.duplicate) {
          return reply.code(409).send({ error: "This bank connection is already linked." });
        }
        return reply.code(201).send({
          connection: result.connection,
          accounts: result.connection.accounts,
          sync: result.sync,
          warning: result.warning ?? null,
        });
      } catch (error) {
        if (error instanceof PlaidGatewayError) {
          return reply.code(400).send({ error: error.message });
        }
        throw error;
      }
    });

    routes.get("/api/plaid/connections", {
      schema: {
        response: {
          200: {
            type: "object",
            required: ["connections"],
            properties: { connections: { type: "array", items: connectionSchema } },
          },
        },
      },
    }, async (request) => ({ connections: await listConnections(pool, request.userId) }));

    routes.get<{ Params: { id: string } }>("/api/plaid/connections/:id", {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuidSchema } },
        response: {
          200: {
            type: "object",
            required: ["connection"],
            properties: { connection: connectionSchema },
          },
          404: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
        },
      },
    }, async (request, reply) => {
      const connection = await getConnection(pool, request.userId, request.params.id);
      if (!connection) return reply.code(404).send({ error: "Plaid connection not found" });
      return { connection };
    });

    routes.post<{ Params: { id: string } }>("/api/plaid/connections/:id/sync", {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuidSchema } },
        response: {
          200: {
            type: "object",
            required: ["connection", "sync"],
            properties: { connection: connectionSchema, sync: syncSummarySchema },
          },
          404: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
          409: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
          502: { type: "object", required: ["error"], properties: { error: { type: "string" } } },
        },
      },
    }, async (request, reply) => {
      try {
        const sync = await syncConnection(pool, request.userId, request.params.id, gateway, config.tokenEncryptionKey);
        if (!sync) return reply.code(404).send({ error: "Plaid connection not found" });
        const connection = await getConnection(pool, request.userId, request.params.id);
        if (!connection) return reply.code(404).send({ error: "Plaid connection not found" });
        return { connection, sync };
      } catch (error) {
        if (error instanceof PlaidSyncConflictError || error instanceof PlaidConnectionChangedError) {
          return reply.code(409).send({ error: error.message });
        }
        if (error instanceof PlaidGatewayError) {
          return reply.code(502).send({ error: error.message });
        }
        throw error;
      }
    });

    routes.delete<{ Params: { id: string } }>("/api/plaid/connections/:id", {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuidSchema } },
      },
    }, async (request, reply) => {
      if (!await removeConnection(pool, request.userId, request.params.id, gateway, config.tokenEncryptionKey)) {
        return reply.code(404).send({ error: "Plaid connection not found" });
      }
      return reply.code(204).send();
    });
  });
}


