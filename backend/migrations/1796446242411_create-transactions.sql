-- Up Migration
CREATE TABLE transactions (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    date DATE NOT NULL CHECK (date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    description TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0 AND amount <= 9999999999.99)
);

CREATE INDEX transactions_user_date_id_idx
    ON transactions (user_id, date DESC, id ASC);

-- Down Migration
DROP TABLE transactions;