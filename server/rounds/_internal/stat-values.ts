/** Validates and transactionally saves typed stat values for the current user's active round. */

import "server-only";

import type { PoolClient } from "pg";
import { getDb } from "../../db";
import { getSession } from "../../accounts/queries";
import { isStatValue } from "../../../shared/rounds/golf-stats";
import type { Result } from "../../../shared/rounds/result";
import type { StatKind } from "../../../shared/rounds/types";

export async function saveStatValue(
	roundId: number,
	playerId: number,
	statId: number,
	hole: number,
	value: number | boolean | null,
): Promise<Result>
{
	const session = await getSession();

	if (!session)
	{
		return {
			ok: false,
			error: "Your session has expired. Please sign in again.",
		};
	}

	if (![roundId, playerId, statId].every((id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647) ||
		!Number.isInteger(hole) || hole < 1 || hole > 18)
	{
		return {
			ok: false,
			error: "Invalid stat or hole. Return to the round to refresh its settings.",
		};
	}

	let client: PoolClient | undefined;

	try
	{
		client = await getDb().connect();
		await client.query("BEGIN");
		const round = await client.query(
			"SELECT id FROM golf_rounds WHERE id = $1 AND user_id = $2 AND finished_at IS NULL FOR UPDATE",
			[roundId, session.user.id],
		);
		const stat = await client.query<{
			kind: StatKind;
		}>(
			`SELECT s.kind FROM round_player_stats s JOIN round_scores h
			 ON h.round_id = s.round_id AND h.player_id = s.player_id AND h.hole_number = $4
			 WHERE s.round_id = $1 AND s.player_id = $2 AND s.id = $3
			 AND EXISTS (SELECT 1 FROM golf_rounds r, jsonb_array_elements(r.snapshot->'scorecard'->'holes') hole
			 WHERE r.id = $1 AND (hole->>'hole_number')::int = $4)`,
			[roundId, playerId, statId, hole],
		);
		const kind = stat.rows[0]?.kind;

		if (!round.rowCount || !kind || !isStatValue(kind, value))
		{
			await client.query("ROLLBACK");
			let error = "Enter a whole number from 0 to 99 or a Boolean value matching the stat type, or clear it.";

			if (!round.rowCount)
			{
				error = "This round is no longer active or is unavailable.";
			}
			else if (!kind)
			{
				error = "Stat, player, or hole not found. Reload the round to refresh its settings.";
			}

			return {
				ok: false,
				error,
			};
		}

		if (value === null)
		{
			await client.query(
				"DELETE FROM round_stat_values WHERE round_id = $1 AND player_id = $2 AND stat_id = $3 AND hole_number = $4",
				[roundId, playerId, statId, hole],
			);
		}
		else
		{
			await client.query(
				`INSERT INTO round_stat_values (round_id, player_id, stat_id, hole_number, kind, numeric_value, boolean_value)
				 VALUES ($1, $2, $3, $4, $5, $6, $7)
				 ON CONFLICT (round_id, player_id, stat_id, hole_number)
				 DO UPDATE SET numeric_value = EXCLUDED.numeric_value, boolean_value = EXCLUDED.boolean_value`,
				[roundId, playerId, statId, hole, kind, kind === "numeric" ? value : null, kind === "boolean" ? value : null],
			);
		}

		await client.query("COMMIT");
		return {
			ok: true,
		};
	}
	catch (error)
	{
		if (client)
		{
			await client.query("ROLLBACK");
		}

		console.error("Could not save stat:", error);
		return {
			ok: false,
			error: "Stat not saved. Check your connection and try again.",
		};
	}
	finally
	{
		client?.release();
	}
}
