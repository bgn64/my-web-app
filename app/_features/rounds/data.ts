/** Reads a user's rounds with participant names and scores, presenting them against their saved course snapshots. */

import "server-only";

import { getDb } from "../../_lib/db";
import type { GolfRound } from "./types";
import { presentRound } from "./round-snapshot";
import type { StoredRound } from "./round-snapshot";

const roundColumns = `
	r.id, r.snapshot, r.started_at, r.finished_at,
	(SELECT json_agg(json_build_object('id', p.id, 'position', p.position,
		'name', CASE WHEN p.position = 1 THEN u.name ELSE p.name END) ORDER BY p.position)
		FROM round_players p WHERE p.round_id = r.id) AS players,
	COALESCE((SELECT json_agg(json_build_object('player_id', s.player_id,
		'hole_number', s.hole_number, 'strokes', s.strokes) ORDER BY s.player_id, s.hole_number)
		FROM round_scores s WHERE s.round_id = r.id), '[]') AS scores,
	COALESCE((SELECT json_agg(json_build_object('id', s.id, 'player_id', s.player_id,
		'name', s.name, 'kind', s.kind, 'position', s.position) ORDER BY s.player_id, s.position)
		FROM round_player_stats s WHERE s.round_id = r.id), '[]') AS stats,
	COALESCE((SELECT json_agg(json_build_object('stat_id', v.stat_id, 'player_id', v.player_id,
		'hole_number', v.hole_number, 'kind', v.kind,
		'numeric_value', v.numeric_value, 'boolean_value', v.boolean_value))
		FROM round_stat_values v WHERE v.round_id = r.id), '[]') AS stat_values`;

export async function getRounds(userId: string, active: boolean): Promise<GolfRound[]>
{
	const result = await getDb().query<StoredRound>(
		`SELECT ${roundColumns} FROM golf_rounds r JOIN "user" u ON u.id = r.user_id
		 WHERE r.user_id = $1 AND (r.finished_at IS NULL) = $2
		 ORDER BY COALESCE(r.finished_at, r.started_at) DESC, r.id DESC`,
		[userId, active],
	);

	return result.rows.map(presentRound);
}

export async function getRound(userId: string, id: number): Promise<GolfRound | null>
{
	const result = await getDb().query<StoredRound>(
		`SELECT ${roundColumns} FROM golf_rounds r JOIN "user" u ON u.id = r.user_id
		 WHERE r.user_id = $1 AND r.id = $2`,
		[userId, id],
	);

	return result.rows[0] ? presentRound(result.rows[0]) : null;
}
