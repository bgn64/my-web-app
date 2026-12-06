import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { configureResourceRoutes, uuidSchema } from "../resource-routes.js";
import {
  addBudget, addGroup, addItem, listBudgets, listGroups, listItems,
  removeBudget, removeGroup, removeItem,
  type MonthlyBudgetInput, type BudgetItemInput,
} from "./queries.js";

const nameSchema = { type: "string", pattern: "\\S" };
const budgetProperties = {
  year: { type: "integer", minimum: 1, maximum: 9999 },
  month: { type: "integer", minimum: 1, maximum: 12 },
};
const itemProperties = {
  name: nameSchema,
  type: { type: "string", enum: ["credit", "debit"] },
  amount: { type: "string", pattern: "^(0|[1-9][0-9]{0,9})[.][0-9]{2}$" },
};
const budgetSchema = {
  type: "object", additionalProperties: false, required: ["id", "year", "month"],
  properties: { id: uuidSchema, ...budgetProperties },
};
const groupSchema = {
  type: "object", additionalProperties: false, required: ["id", "monthlyBudgetId", "name"],
  properties: { id: uuidSchema, monthlyBudgetId: uuidSchema, name: nameSchema },
};
const itemSchema = {
  type: "object", additionalProperties: false, required: ["id", "groupId", ...Object.keys(itemProperties)],
  properties: { id: uuidSchema, groupId: uuidSchema, ...itemProperties },
};
const idParams = {
  type: "object", required: ["id"], properties: { id: uuidSchema },
};
const budgetParams = {
  type: "object", required: ["budgetId"], properties: { budgetId: uuidSchema },
};
const groupParams = {
  type: "object", required: ["groupId"], properties: { groupId: uuidSchema },
};

export function registerBudgetRoutes(app: FastifyInstance, pool: Pool, auth: Auth, publicOrigin: string) {
  app.register(async (routes) => {
    configureResourceRoutes(routes, auth, publicOrigin);

    routes.get("/api/monthly-budgets", {
      schema: { response: { 200: {
        type: "object", required: ["monthlyBudgets"],
        properties: { monthlyBudgets: { type: "array", items: budgetSchema } },
      } } },
    }, async (request) => ({ monthlyBudgets: await listBudgets(pool, request.userId) }));

    routes.post<{ Body: MonthlyBudgetInput }>("/api/monthly-budgets", {
      schema: {
        body: { type: "object", additionalProperties: false, required: ["year", "month"], properties: budgetProperties },
        response: { 201: {
          type: "object", required: ["monthlyBudget"], properties: { monthlyBudget: budgetSchema },
        } },
      },
    }, async (request, reply) => {
      const monthlyBudget = await addBudget(pool, request.userId, request.body);
      if (!monthlyBudget) return reply.code(409).send({ error: "Monthly budget already exists" });
      return reply.code(201).send({ monthlyBudget });
    });

    routes.delete<{ Params: { id: string } }>("/api/monthly-budgets/:id", {
      schema: { params: idParams },
    }, async (request, reply) => {
      if (!await removeBudget(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Monthly budget not found" });
      }
      return reply.code(204).send();
    });

    routes.get<{ Params: { budgetId: string } }>("/api/monthly-budgets/:budgetId/groups", {
      schema: { params: budgetParams, response: { 200: {
        type: "object", required: ["groups"], properties: { groups: { type: "array", items: groupSchema } },
      } } },
    }, async (request, reply) => {
      const groups = await listGroups(pool, request.userId, request.params.budgetId);
      if (groups === null) return reply.code(404).send({ error: "Monthly budget not found" });
      return { groups };
    });

    routes.post<{ Params: { budgetId: string }; Body: { name: string } }>("/api/monthly-budgets/:budgetId/groups", {
      schema: {
        params: budgetParams,
        body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: nameSchema } },
        response: { 201: { type: "object", required: ["group"], properties: { group: groupSchema } } },
      },
    }, async (request, reply) => {
      const group = await addGroup(pool, request.userId, request.params.budgetId, request.body.name.trim());
      if (!group) return reply.code(404).send({ error: "Monthly budget not found" });
      return reply.code(201).send({ group });
    });

    routes.delete<{ Params: { id: string } }>("/api/budget-item-groups/:id", {
      schema: { params: idParams },
    }, async (request, reply) => {
      if (!await removeGroup(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Budget item group not found" });
      }
      return reply.code(204).send();
    });

    routes.get<{ Params: { groupId: string } }>("/api/budget-item-groups/:groupId/items", {
      schema: { params: groupParams, response: { 200: {
        type: "object", required: ["items"], properties: { items: { type: "array", items: itemSchema } },
      } } },
    }, async (request, reply) => {
      const items = await listItems(pool, request.userId, request.params.groupId);
      if (items === null) return reply.code(404).send({ error: "Budget item group not found" });
      return { items };
    });

    routes.post<{ Params: { groupId: string }; Body: BudgetItemInput }>("/api/budget-item-groups/:groupId/items", {
      schema: {
        params: groupParams,
        body: { type: "object", additionalProperties: false, required: Object.keys(itemProperties), properties: itemProperties },
        response: { 201: { type: "object", required: ["item"], properties: { item: itemSchema } } },
      },
    }, async (request, reply) => {
      const item = await addItem(pool, request.userId, request.params.groupId, {
        ...request.body, name: request.body.name.trim(),
      });
      if (!item) return reply.code(404).send({ error: "Budget item group not found" });
      return reply.code(201).send({ item });
    });

    routes.delete<{ Params: { id: string } }>("/api/budget-items/:id", {
      schema: { params: idParams },
    }, async (request, reply) => {
      if (!await removeItem(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Budget item not found" });
      }
      return reply.code(204).send();
    });
  });
}
