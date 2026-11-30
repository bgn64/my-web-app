-- Adds optional player-owned stat definitions and entered per-hole values.

-- Up Migration
CREATE TABLE round_player_stats (
    id SERIAL PRIMARY KEY,
    round_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    name TEXT NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 80),
    kind TEXT NOT NULL CHECK (kind IN ('numeric', 'boolean')),
    UNIQUE (round_id, player_id, position),
    UNIQUE (round_id, player_id, id, kind),
    FOREIGN KEY (round_id, player_id) REFERENCES round_players(round_id, id) ON DELETE CASCADE
);

CREATE TABLE round_stat_values (
    round_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    stat_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    hole_number SMALLINT NOT NULL,
    numeric_value SMALLINT,
    boolean_value BOOLEAN,
    PRIMARY KEY (round_id, player_id, stat_id, hole_number),
    FOREIGN KEY (round_id, player_id, stat_id, kind)
        REFERENCES round_player_stats(round_id, player_id, id, kind) ON DELETE CASCADE,
    FOREIGN KEY (round_id, player_id, hole_number)
        REFERENCES round_scores(round_id, player_id, hole_number) ON DELETE CASCADE,
    CHECK (
        (kind = 'numeric' AND numeric_value IS NOT NULL AND numeric_value BETWEEN 0 AND 99 AND boolean_value IS NULL) OR
        (kind = 'boolean' AND boolean_value IS NOT NULL AND numeric_value IS NULL)
    )
);

-- Down Migration
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM round_player_stats) THEN
        RAISE EXCEPTION 'Remove stats explicitly before reverting stat storage.';
    END IF;
END $$;
DROP TABLE round_stat_values;
DROP TABLE round_player_stats;
