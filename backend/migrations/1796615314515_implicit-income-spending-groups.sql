-- Up Migration
ALTER TABLE budget_items ADD COLUMN monthly_budget_id UUID;
UPDATE budget_items i SET monthly_budget_id = g.monthly_budget_id
FROM budget_item_groups g WHERE i.group_id = g.id;

ALTER TABLE budget_item_groups RENAME TO spending_groups;
ALTER TABLE budget_items RENAME COLUMN group_id TO spending_group_id;
ALTER TABLE budget_items ALTER COLUMN spending_group_id DROP NOT NULL;
UPDATE budget_items SET spending_group_id = NULL WHERE type = 'credit';
ALTER TABLE budget_items DROP COLUMN type;
ALTER TABLE budget_items ALTER COLUMN monthly_budget_id SET NOT NULL;
ALTER TABLE budget_items DROP CONSTRAINT budget_items_group_id_fkey;
ALTER TABLE spending_groups ADD CONSTRAINT spending_groups_id_budget_unique
    UNIQUE (id, monthly_budget_id);
ALTER TABLE budget_items ADD CONSTRAINT budget_items_budget_fkey
    FOREIGN KEY (monthly_budget_id) REFERENCES monthly_budgets(id) ON DELETE CASCADE;
ALTER TABLE budget_items ADD CONSTRAINT budget_items_spending_group_budget_fkey
    FOREIGN KEY (spending_group_id, monthly_budget_id)
    REFERENCES spending_groups(id, monthly_budget_id) ON DELETE CASCADE;
ALTER INDEX budget_item_groups_parent_id_idx RENAME TO spending_groups_parent_id_idx;
ALTER INDEX budget_items_parent_id_idx RENAME TO budget_items_spending_group_id_idx;
CREATE INDEX budget_items_budget_id_idx ON budget_items (monthly_budget_id, id);

-- Down Migration
DO $$ BEGIN
    RAISE EXCEPTION 'Implicit income migration is forward-only. Restore a pre-migration backup for an exact downgrade.';
END $$;