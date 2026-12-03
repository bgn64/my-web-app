-- Up Migration
-- Retain submissions without account attribution after account deletion.
CREATE TABLE feedback (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    user_id TEXT REFERENCES "user" (id) ON DELETE SET NULL,
    message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000 AND message ~ '[^[:space:]]')
);

CREATE INDEX feedback_user_id_idx ON feedback (user_id);

-- Down Migration
DROP TABLE feedback;
