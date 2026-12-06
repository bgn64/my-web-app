-- Up Migration
ALTER TABLE transactions
    ADD COLUMN budget_item_id UUID REFERENCES budget_items(id) ON DELETE SET NULL;
CREATE INDEX transactions_budget_item_id_idx ON transactions (budget_item_id)
    WHERE budget_item_id IS NOT NULL;

-- Down Migration
ALTER TABLE transactions DROP COLUMN budget_item_id;