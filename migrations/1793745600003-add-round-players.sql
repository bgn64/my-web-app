-- Adds round participants and player-specific scores while preserving existing owner scores.
-- Blocks rollback while guests remain to avoid silently deleting their scores.

-- Up Migration
CREATE TABLE round_players (
    id SERIAL PRIMARY KEY,
    round_id INTEGER NOT NULL REFERENCES golf_rounds(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 4),
    name TEXT,
    UNIQUE (round_id, position),
    UNIQUE (round_id, id),
    CHECK (
        (position = 1 AND name IS NULL) OR
        (position > 1 AND name IS NOT NULL AND name = btrim(name) AND char_length(name) BETWEEN 1 AND 80)
    )
);

INSERT INTO round_players (round_id, position) SELECT id, 1 FROM golf_rounds;

ALTER TABLE round_scores ADD COLUMN player_id INTEGER;
UPDATE round_scores s SET player_id = p.id
FROM round_players p WHERE p.round_id = s.round_id AND p.position = 1;
ALTER TABLE round_scores ALTER COLUMN player_id SET NOT NULL;
ALTER TABLE round_scores DROP CONSTRAINT round_scores_pkey;
ALTER TABLE round_scores ADD PRIMARY KEY (round_id, player_id, hole_number);
ALTER TABLE round_scores ADD FOREIGN KEY (round_id, player_id)
    REFERENCES round_players(round_id, id) ON DELETE CASCADE;

-- Down Migration
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM round_players WHERE position > 1) THEN
        RAISE EXCEPTION 'Remove guest players explicitly before reverting multiplayer storage.';
    END IF;
END $$;
ALTER TABLE round_scores DROP COLUMN player_id;
ALTER TABLE round_scores ADD PRIMARY KEY (round_id, hole_number);
DROP TABLE round_players;
