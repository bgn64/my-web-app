-- Up Migration
CREATE TABLE monthly_budgets (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    year INTEGER NOT NULL CHECK (year BETWEEN 1 AND 9999),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    CONSTRAINT monthly_budgets_user_period_unique UNIQUE (user_id, year, month)
);

CREATE TABLE spending_groups (
    id UUID PRIMARY KEY,
    monthly_budget_id UUID NOT NULL REFERENCES monthly_budgets(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
    CONSTRAINT spending_groups_id_budget_unique UNIQUE (id, monthly_budget_id)
);
CREATE INDEX spending_groups_parent_id_idx ON spending_groups (monthly_budget_id, id);

CREATE TABLE budget_items (
    id UUID PRIMARY KEY,
    spending_group_id UUID,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0 AND amount <= 9999999999.99),
    monthly_budget_id UUID NOT NULL,
    CONSTRAINT budget_items_budget_fkey
        FOREIGN KEY (monthly_budget_id) REFERENCES monthly_budgets(id) ON DELETE CASCADE,
    CONSTRAINT budget_items_spending_group_budget_fkey
        FOREIGN KEY (spending_group_id, monthly_budget_id)
        REFERENCES spending_groups(id, monthly_budget_id) ON DELETE CASCADE
);
CREATE INDEX budget_items_spending_group_id_idx ON budget_items (spending_group_id, id);
CREATE INDEX budget_items_budget_id_idx ON budget_items (monthly_budget_id, id);
CREATE UNIQUE INDEX budget_items_budget_name_unique
    ON budget_items (monthly_budget_id, lower(btrim(name, E' \t\n\r\f' || chr(11) || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')));

CREATE TABLE transactions (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    date DATE NOT NULL CHECK (date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    description TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0 AND amount <= 9999999999.99),
    budget_item_id UUID REFERENCES budget_items(id) ON DELETE SET NULL,
    import_fingerprint TEXT CHECK (import_fingerprint IS NULL OR import_fingerprint ~ '^[0-9a-f]{64}$')
);
CREATE INDEX transactions_user_date_id_idx
    ON transactions (user_id, date DESC, id ASC);
CREATE INDEX transactions_budget_item_id_idx ON transactions (budget_item_id)
    WHERE budget_item_id IS NOT NULL;
CREATE UNIQUE INDEX transactions_user_import_fingerprint_unique
    ON transactions (user_id, import_fingerprint)
    WHERE import_fingerprint IS NOT NULL;

CREATE TABLE csv_imports (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL CHECK (length(btrim(file_name)) BETWEEN 1 AND 255),
    imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    total_count INTEGER NOT NULL CHECK (total_count BETWEEN 1 AND 1000),
    new_count INTEGER NOT NULL CHECK (new_count BETWEEN 0 AND total_count),
    duplicate_count INTEGER NOT NULL CHECK (duplicate_count = total_count - new_count),
    skipped_count INTEGER NOT NULL CHECK (skipped_count BETWEEN 0 AND 1000),
    earliest_date DATE NOT NULL CHECK (earliest_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    latest_date DATE NOT NULL CHECK (latest_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    CHECK (earliest_date <= latest_date)
);
CREATE INDEX csv_imports_user_imported_at_idx
    ON csv_imports (user_id, imported_at DESC, id DESC);

-- Down Migration
DROP TABLE transactions;
DROP TABLE csv_imports;
DROP TABLE budget_items;
DROP TABLE spending_groups;
DROP TABLE monthly_budgets;
