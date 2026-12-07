-- Up Migration
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM budget_items
        GROUP BY monthly_budget_id, lower(btrim(name, E' \t\n\r\f' || chr(11) || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate budget item names exist. Rename conflicting items within each monthly budget before migrating.';
    END IF;
END $$;

CREATE UNIQUE INDEX budget_items_budget_name_unique
    ON budget_items (monthly_budget_id, lower(btrim(name, E' \t\n\r\f' || chr(11) || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')));

-- Down Migration
DROP INDEX budget_items_budget_name_unique;
