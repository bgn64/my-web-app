import { Ajv } from "ajv";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { requireSession } from "../auth-routes.js";
import {
  addTransaction,
  listTransactions,
  removeTransaction,
  type TransactionInput,
} from "./queries.js";

declare module "fastify" {
  interface FastifyRequest {
    transactionUserId: string;
  }
}

function isCalendarDate(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}

const properties = {
  date: { type: "string", format: "calendar-date" },
  description: { type: "string" },
  type: { type: "string", enum: ["credit", "debit"] },
  amount: {
    type: "string",
    pattern: "^(0|[1-9][0-9]{0,9})[.][0-9]{2}$",
    not: { const: "0.00" },
  },
};
const transactionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", ...Object.keys(properties)],
  properties: { id: { type: "string" }, ...properties },
};

export function registerTransactionRoutes(
  app: FastifyInstance,
  pool: Pool,
  auth: Auth,
  publicOrigin: string,
) {
  app.register(async (routes) => {
    const validator = new Ajv({ coerceTypes: false, removeAdditional: false, allErrors: false });
    validator.addFormat("calendar-date", isCalendarDate);
    routes.setValidatorCompiler(({ schema }) => validator.compile(schema));
    routes.decorateRequest("transactionUserId", "");

    routes.addHook("onRequest", async (request, reply) => {
      reply.header("cache-control", "no-store");
      const session = await requireSession(auth, request, reply);
      if (!session) {
        return reply;
      }
      request.transactionUserId = session.user.id;

      if (request.method === "POST" || request.method === "DELETE") {
        const origin = request.headers.origin;
        if (
          (origin !== undefined && origin !== publicOrigin) ||
          request.headers["sec-fetch-site"] === "cross-site"
        ) {
          return reply.code(403).send({ error: "Forbidden" });
        }
      }
    });

    routes.get("/api/transactions", {
      schema: {
        response: {
          200: {
            type: "object",
            required: ["transactions"],
            properties: { transactions: { type: "array", items: transactionSchema } },
          },
        },
      },
    }, async (request) => ({
      transactions: await listTransactions(pool, request.transactionUserId),
    }));

    routes.post<{ Body: TransactionInput }>("/api/transactions", {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: Object.keys(properties),
          properties,
        },
        response: {
          201: {
            type: "object",
            required: ["transaction"],
            properties: { transaction: transactionSchema },
          },
        },
      },
    }, async (request, reply) => {
      const transaction = await addTransaction(pool, request.transactionUserId, request.body);
      return reply.code(201).send({ transaction });
    });

    routes.delete<{ Params: { id: string } }>("/api/transactions/:id", {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: {
            id: {
              type: "string",
              pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
            },
          },
        },
      },
    }, async (request, reply) => {
      if (!await removeTransaction(pool, request.transactionUserId, request.params.id)) {
        return reply.code(404).send({ error: "Transaction not found" });
      }
      return reply.code(204).send();
    });
  });
}
