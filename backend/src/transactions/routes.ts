import type { FastifyInstance, FastifySchemaValidationError } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { configureResourceRoutes, uuidSchema } from "../resource-routes.js";
import {
  addTransaction,
  addTransactions,
  categorizeTransaction,
  listTransactions,
  removeTransaction,
  monthlyTransactionPage,
  type TransactionInput,
  transactionPage, type TransactionPosition,
} from "./queries.js";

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
  required: ["id", "budgetItemId", ...Object.keys(properties)],
  properties: {
    id: { type: "string" },
    budgetItemId: { ...uuidSchema, type: ["string", "null"] },
    ...properties,
  },
};
const transactionInputSchema = {
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
};

function parseCursor(cursor: string): TransactionPosition | null {
  const decoded = Buffer.from(cursor, "base64url").toString("utf8");
  const parts = decoded.split("|");
  if (Buffer.from(decoded).toString("base64url") !== cursor || parts.length !== 2 ||
    !isCalendarDate(parts[0]) || !new RegExp(uuidSchema.pattern).test(parts[1])) return null;
  return { date: parts[0], id: parts[1] };
}

export function registerTransactionRoutes(
  app: FastifyInstance,
  pool: Pool,
  auth: Auth,
  publicOrigin: string,
) {
  app.register(async (routes) => {
    const validator = configureResourceRoutes(routes, auth, publicOrigin);
    validator.addFormat("calendar-date", isCalendarDate);

    routes.get<{ Querystring: { limit?: string; cursor?: string; budgetId?: string } }>("/api/transactions", {
      schema: {
        querystring: {
          type: "object", additionalProperties: false,
          properties: {
            limit: { type: "string", pattern: "^(100|[1-9][0-9]?)$" },
            cursor: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_-]+$" },
            budgetId: uuidSchema,
          },
        },
        response: {
          200: {
            type: "object",
            required: ["transactions"],
            properties: {
              transactions: { type: "array", items: transactionSchema },
              nextCursor: { type: ["string", "null"] },
            },
          },
        },
      },
    }, async (request, reply) => {
      const { limit, cursor, budgetId } = request.query;
      if (limit === undefined && cursor === undefined && budgetId === undefined) {
        return { transactions: await listTransactions(pool, request.userId) };
      }
      let position: TransactionPosition | undefined;
      if (cursor) {
        const parsed = parseCursor(cursor);
        if (!parsed) return reply.code(400).send({ error: "Invalid transaction cursor" });
        position = parsed;
      }
      const page = await transactionPage(pool, request.userId, Number(limit ?? 50), position, budgetId);
      if (!page) return reply.code(404).send({ error: "Monthly budget not found" });
      return page;
    });

    routes.get<{ Params: { budgetId: string }; Querystring: { limit?: string; cursor?: string; status: "categorized" | "uncategorized"; search?: string } }>(
      "/api/monthly-budgets/:budgetId/transactions", {
        schema: {
          params: { type: "object", required: ["budgetId"], properties: { budgetId: uuidSchema } },
          querystring: { type: "object", additionalProperties: false, required: ["status"], properties: {
            limit: { type: "string", pattern: "^(100|[1-9][0-9]?)$" },
            cursor: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_-]+$" },
            status: { type: "string", enum: ["categorized", "uncategorized"] },
            search: { type: "string", maxLength: 500 },
          } },
          response: { 200: { type: "object", required: ["transactions", "nextCursor"], properties: {
            transactions: { type: "array", items: { ...transactionSchema,
              required: [...transactionSchema.required, "budgetItemName"],
              properties: { ...transactionSchema.properties, budgetItemName: { type: ["string", "null"] } } } },
            nextCursor: { type: ["string", "null"] },
          } } },
        },
      }, async (request, reply) => {
        const { limit, cursor, status, search } = request.query;
        const position = cursor ? parseCursor(cursor) : undefined;
        if (position === null) return reply.code(400).send({ error: "Invalid transaction cursor" });
        const page = await monthlyTransactionPage(pool, request.userId, request.params.budgetId,
          Number(limit ?? 50), status, search ?? "", position);
        if (!page) return reply.code(404).send({ error: "Monthly budget not found" });
        return page;
      },
    );

    routes.post<{ Body: TransactionInput }>("/api/transactions", {
      schema: {
        body: transactionInputSchema,
        response: {
          201: {
            type: "object",
            required: ["transaction"],
            properties: { transaction: transactionSchema },
          },
        },
      },
    }, async (request, reply) => {
      const transaction = await addTransaction(pool, request.userId, request.body);
      return reply.code(201).send({ transaction });
    });

    routes.post<{ Body: { transactions: TransactionInput[] } }>("/api/transactions/bulk", {
      attachValidation: true,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["transactions"],
          properties: {
            transactions: { type: "array", minItems: 1, maxItems: 1000, items: transactionInputSchema },
          },
        },
        response: {
          201: {
            type: "object",
            required: ["transactions"],
            properties: { transactions: { type: "array", items: transactionSchema } },
          },
        },
      },
    }, async (request, reply) => {
      if (request.validationError) {
        const errors = request.validationError.validation.map((error: FastifySchemaValidationError) => {
          const row = /^\/transactions\/(\d+)(?:\/|$)/.exec(error.instancePath);
          return {
            index: row ? Number(row[1]) : null,
            path: error.instancePath,
            message: error.message,
          };
        });
        return reply.code(400).send({ error: "Invalid transaction batch", errors });
      }
      const transactions = await addTransactions(pool, request.userId, request.body.transactions);
      return reply.code(201).send({ transactions });
    });

    routes.patch<{ Params: { id: string }; Body: { budgetItemId: string | null } }>("/api/transactions/:id", {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: uuidSchema },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["budgetItemId"],
          properties: { budgetItemId: { ...uuidSchema, type: ["string", "null"] } },
        },
        response: {
          200: {
            type: "object",
            required: ["transaction"],
            properties: { transaction: transactionSchema },
          },
        },
      },
    }, async (request, reply) => {
      const transaction = await categorizeTransaction(pool, request.userId, request.params.id, request.body.budgetItemId);
      if (!transaction) {
        return reply.code(404).send({ error: "Transaction or budget item not found" });
      }
      return { transaction };
    });

    routes.delete<{ Params: { id: string } }>("/api/transactions/:id", {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: {
            id: uuidSchema,
          },
        },
      },
    }, async (request, reply) => {
      if (!await removeTransaction(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Transaction not found" });
      }
      return reply.code(204).send();
    });
  });
}
