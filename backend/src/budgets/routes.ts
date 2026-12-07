import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import type { Auth } from "../auth.js";
import { configureResourceRoutes, uuidSchema } from "../resource-routes.js";
import {
  addBudget, addSpendingGroup, addSpendingItem, addIncomeItem, listBudgets, listSpendingGroups, listSpendingItems,
  removeBudget, removeSpendingGroup, removeItem,
  type MonthlyBudgetInput, type BudgetItemInput, type BudgetItemUpdate,
  budgetDetail, copyBudget, updateItem, renameSpendingGroup,
} from "./queries.js";

const nameSchema = { type: "string", pattern: "\\S" };
const budgetProperties = {
  year: { type: "integer", minimum: 1, maximum: 9999 },
  month: { type: "integer", minimum: 1, maximum: 12 },
};
const itemProperties = {
  name: nameSchema,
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
  type: "object", additionalProperties: false, required: ["id", "monthlyBudgetId", "spendingGroupId", ...Object.keys(itemProperties)],
  properties: { id: uuidSchema, monthlyBudgetId: uuidSchema, spendingGroupId: { ...uuidSchema, type: ["string", "null"] }, ...itemProperties },
};
const itemDetailSchema = {
  ...itemSchema, required: [...itemSchema.required, "actualAmount"],
  properties: {
    ...itemSchema.properties,
    actualAmount: { type: "string", pattern: "^-?(0|[1-9][0-9]*)[.][0-9]{2}$" },
  },
};
const incomeGroupSchema = {
  type: "object", additionalProperties: false, required: ["monthlyBudgetId", "items"],
  properties: { monthlyBudgetId: uuidSchema, items: { type: "array", items: itemDetailSchema } },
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

function isDuplicateItemName(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505" &&
    "constraint" in error && error.constraint === "budget_items_budget_name_unique";
}

export function registerBudgetRoutes(app: FastifyInstance, pool: Pool, auth: Auth, publicOrigin: string) {
  app.register(async (routes) => {
    configureResourceRoutes(routes, auth, publicOrigin);

    routes.get("/api/monthly-budgets", {
      schema: { response: { 200: {
        type: "object", required: ["monthlyBudgets"],
        properties: { monthlyBudgets: { type: "array", items: budgetSchema } },
      } } },
    }, async (request) => ({ monthlyBudgets: await listBudgets(pool, request.userId) }));

    routes.get<{ Params: { id: string } }>("/api/monthly-budgets/:id", {
      schema: { params: idParams, response: { 200: {
        type: "object", required: ["monthlyBudget", "incomeGroup", "spendingGroups"],
        properties: {
          monthlyBudget: budgetSchema,
          incomeGroup: incomeGroupSchema,
          spendingGroups: { type: "array", items: {
            ...groupSchema, required: [...groupSchema.required, "items"],
            properties: { ...groupSchema.properties, items: { type: "array", items: itemDetailSchema } },
          } },
        },
      } } },
    }, async (request, reply) => {
      const detail = await budgetDetail(pool, request.userId, request.params.id);
      if (!detail) return reply.code(404).send({ error: "Monthly budget not found" });
      return detail;
    });

    routes.post<{ Body: MonthlyBudgetInput & { copyFromBudgetId?: string } }>("/api/monthly-budgets", {
      schema: {
        body: { type: "object", additionalProperties: false, required: ["year", "month"],
          properties: { ...budgetProperties, copyFromBudgetId: uuidSchema } },
        response: { 201: {
          type: "object", required: ["monthlyBudget"], properties: { monthlyBudget: budgetSchema },
        } },
      },
    }, async (request, reply) => {
      if (request.body.copyFromBudgetId) {
        const result = await copyBudget(pool, request.userId, request.body, request.body.copyFromBudgetId);
        if ("error" in result) {
          if (result.error === "missing") return reply.code(404).send({ error: "Source monthly budget not found" });
          if (result.error === "period") return reply.code(400).send({ error: "Copy source must be the previous calendar month" });
          return reply.code(409).send({ error: "Monthly budget already exists" });
        }
        return reply.code(201).send(result);
      }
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

    routes.get<{ Params: { budgetId: string } }>("/api/monthly-budgets/:budgetId/income-group", {
      schema: { params: budgetParams, response: { 200: {
        type: "object", required: ["incomeGroup"], properties: { incomeGroup: incomeGroupSchema },
      } } },
    }, async (request, reply) => {
      const detail = await budgetDetail(pool, request.userId, request.params.budgetId);
      if (!detail) return reply.code(404).send({ error: "Monthly budget not found" });
      return { incomeGroup: detail.incomeGroup };
    });

    routes.post<{ Params: { budgetId: string }; Body: BudgetItemInput }>("/api/monthly-budgets/:budgetId/income-group/items", {
      schema: {
        params: budgetParams,
        body: { type: "object", additionalProperties: false, required: Object.keys(itemProperties), properties: itemProperties },
        response: { 201: { type: "object", required: ["item"], properties: { item: itemSchema } } },
      },
    }, async (request, reply) => {
      const item = await addIncomeItem(pool, request.userId, request.params.budgetId, { ...request.body, name: request.body.name.trim() })
        .catch((error: unknown) => { if (isDuplicateItemName(error)) return "duplicate" as const; throw error; });
      if (item === "duplicate") return reply.code(409).send({ error: "Budget item name already exists in this month" });
      if (!item) return reply.code(404).send({ error: "Monthly budget not found" });
      return reply.code(201).send({ item });
    });

    routes.get<{ Params: { budgetId: string } }>("/api/monthly-budgets/:budgetId/spending-groups", {
      schema: { params: budgetParams, response: { 200: {
        type: "object", required: ["spendingGroups"], properties: { spendingGroups: { type: "array", items: groupSchema } },
      } } },
    }, async (request, reply) => {
      const groups = await listSpendingGroups(pool, request.userId, request.params.budgetId);
      if (groups === null) return reply.code(404).send({ error: "Monthly budget not found" });
      return { spendingGroups: groups };
    });

    routes.post<{ Params: { budgetId: string }; Body: { name: string } }>("/api/monthly-budgets/:budgetId/spending-groups", {
      schema: {
        params: budgetParams,
        body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: nameSchema } },
        response: { 201: { type: "object", required: ["spendingGroup"], properties: { spendingGroup: groupSchema } } },
      },
    }, async (request, reply) => {
      const group = await addSpendingGroup(pool, request.userId, request.params.budgetId, request.body.name.trim());
      if (!group) return reply.code(404).send({ error: "Monthly budget not found" });
      return reply.code(201).send({ spendingGroup: group });
    });

    routes.patch<{ Params: { id: string }; Body: { name: string } }>("/api/spending-groups/:id", {
      schema: {
        params: idParams,
        body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: nameSchema } },
        response: { 200: { type: "object", required: ["spendingGroup"], properties: { spendingGroup: groupSchema } } },
      },
    }, async (request, reply) => {
      const group = await renameSpendingGroup(pool, request.userId, request.params.id, request.body.name.trim());
      if (!group) return reply.code(404).send({ error: "Spending group not found" });
      return { spendingGroup: group };
    });

    routes.delete<{ Params: { id: string } }>("/api/spending-groups/:id", {
      schema: { params: idParams },
    }, async (request, reply) => {
      if (!await removeSpendingGroup(pool, request.userId, request.params.id)) {
        return reply.code(404).send({ error: "Spending group not found" });
      }
      return reply.code(204).send();
    });

    routes.get<{ Params: { groupId: string } }>("/api/spending-groups/:groupId/items", {
      schema: { params: groupParams, response: { 200: {
        type: "object", required: ["items"], properties: { items: { type: "array", items: itemSchema } },
      } } },
    }, async (request, reply) => {
      const items = await listSpendingItems(pool, request.userId, request.params.groupId);
      if (items === null) return reply.code(404).send({ error: "Spending group not found" });
      return { items };
    });

    routes.post<{ Params: { groupId: string }; Body: BudgetItemInput }>("/api/spending-groups/:groupId/items", {
      schema: {
        params: groupParams,
        body: { type: "object", additionalProperties: false, required: Object.keys(itemProperties), properties: itemProperties },
        response: { 201: { type: "object", required: ["item"], properties: { item: itemSchema } } },
      },
    }, async (request, reply) => {
      const item = await addSpendingItem(pool, request.userId, request.params.groupId, {
        ...request.body, name: request.body.name.trim(),
      }).catch((error: unknown) => { if (isDuplicateItemName(error)) return "duplicate" as const; throw error; });
      if (item === "duplicate") return reply.code(409).send({ error: "Budget item name already exists in this month" });
      if (!item) return reply.code(404).send({ error: "Spending group not found" });
      return reply.code(201).send({ item });
    });

    routes.patch<{ Params: { id: string }; Body: BudgetItemUpdate }>("/api/budget-items/:id", {
      schema: {
        params: idParams,
        body: { type: "object", additionalProperties: false, minProperties: 1, properties: itemProperties },
        response: { 200: { type: "object", required: ["item"], properties: { item: itemSchema } } },
      },
    }, async (request, reply) => {
      const item = await updateItem(pool, request.userId, request.params.id, {
        ...request.body, ...(request.body.name !== undefined ? { name: request.body.name.trim() } : {}),
      }).catch((error: unknown) => { if (isDuplicateItemName(error)) return "duplicate" as const; throw error; });
      if (item === "duplicate") return reply.code(409).send({ error: "Budget item name already exists in this month" });
      if (!item) return reply.code(404).send({ error: "Budget item not found" });
      return { item };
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
