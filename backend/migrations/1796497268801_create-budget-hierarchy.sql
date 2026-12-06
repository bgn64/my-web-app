-- Up Migration
CREATE TABLE monthly_budgets (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    year INTEGER NOT NULL CHECK (year BETWEEN 1 AND 9999),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    CONSTRAINT monthly_budgets_user_period_unique UNIQUE (user_id, year, month)
);

CREATE TABLE budget_item_groups (
    id UUID PRIMARY KEY,
    monthly_budget_id UUID NOT NULL REFERENCES monthly_budgets(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0)
);
CREATE INDEX budget_item_groups_parent_id_idx ON budget_item_groups (monthly_budget_id, id);

CREATE TABLE budget_items (
    id UUID PRIMARY KEY,
    group_id UUID NOT NULL REFERENCES budget_item_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
    type TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0 AND amount <= 9999999999.99)
);
CREATE INDEX budget_items_parent_id_idx ON budget_items (group_id, id);

-- Down Migration
DROP TABLE budget_items;
DROP TABLE budget_item_groups;
DROP TABLE monthly_budgets;