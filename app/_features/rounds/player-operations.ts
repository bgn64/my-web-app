/**
 * Validates and atomically saves an owned active round's guest additions and removals.
 * Rejects stale rosters and name edits while preserving retained players' scores.
 */

import "server-only";

import type { PoolClient } from "pg";
import { getDb } from "../../_lib/db";
import { getSession } from "../auth/session";
import type { Result } from "./operations";
import type { GuestPlayerSettings, RoundSettingsInput, StatSettings } from "./types";
import { isStatKind, isStatName } from "./golf-stats";

type StoredGuest = {
	id: number;
	position: number;
	name: string;
};
type StoredStat = StatSettings & {
	id: number;
	position: number;
};

function isId(value: unknown): value is number
{
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function isGuest(value: unknown): value is GuestPlayerSettings
{
	return typeof value === "object" && value !== null && "id" in value && "name" in value &&
		(value.id === null || isId(value.id)) && typeof value.name === "string" &&
		Array.from(value.name.trim()).length >= 1 && Array.from(value.name.trim()).length <= 80 &&
		(!("clientId" in value) || value.clientId === undefined || (value.id === null && typeof value.clientId === "string" &&
			/^new-[1-9]\d*$/.test(value.clientId)));
}

function isStatSettings(value: unknown): value is StatSettings
{
	return typeof value === "object" && value !== null && "id" in value && "playerId" in value &&
		"name" in value && "kind" in value && (value.id === null || isId(value.id)) &&
		(isId(value.playerId) || (typeof value.playerId === "string" && /^new-[1-9]\d*$/.test(value.playerId))) &&
		isStatName(value.name) && isStatKind(value.kind);
}

function isStatDraft(initial: unknown, draft: unknown): boolean
{
	if (initial === undefined && draft === undefined)
	{
		return true;
	}

	if (!Array.isArray(initial) || !Array.isArray(draft) ||
		!initial.every(isStatSettings) || !draft.every(isStatSettings) ||
		!initial.every((stat) => isId(stat.id) && isId(stat.playerId)))
	{
		return false;
	}

	const initialIds = initial.map((stat) => stat.id);
	const retainedIds = draft.filter((stat) => stat.id !== null).map((stat) => stat.id);
	return new Set(initialIds).size === initialIds.length && new Set(retainedIds).size === retainedIds.length;
}

function isSettingsInput(value: unknown): value is RoundSettingsInput
{
	if (typeof value !== "object" || value === null || !("initialPlayers" in value) || !("players" in value) ||
		!Array.isArray(value.initialPlayers) || !Array.isArray(value.players) ||
		value.initialPlayers.length > 3 || value.players.length > 3 ||
		!value.initialPlayers.every(isGuest) || !value.players.every(isGuest) ||
		!isStatDraft("initialStats" in value ? value.initialStats : undefined, "stats" in value ? value.stats : undefined))
	{
		return false;
	}

	const initialIds = value.initialPlayers.map((player) => player.id);
	const savedIds = value.players.filter((player) => player.id !== null).map((player) => player.id);
	const clientIds = value.players.flatMap((player) => player.clientId === undefined ? [] : [player.clientId]);

	return initialIds.every(isId) && new Set(initialIds).size === initialIds.length &&
		new Set(savedIds).size === savedIds.length && new Set(clientIds).size === clientIds.length;
}

async function addGuest(client: PoolClient, roundId: number, position: number, name: string)
{
	const player = await client.query<{
		id: number;
	}>(
		"INSERT INTO round_players (round_id, position, name) VALUES ($1, $2, $3) RETURNING id",
		[roundId, position, name.trim()],
	);
	await client.query(
		`INSERT INTO round_scores (round_id, player_id, hole_number)
		 SELECT r.id, $2, (h->>'hole_number')::int FROM golf_rounds r,
		 jsonb_array_elements(r.snapshot->'scorecard'->'holes') h WHERE r.id = $1`,
		[roundId, player.rows[0].id],
	);
	return player.rows[0].id;
}

function sameStat(stored: StatSettings, draft: Omit<StatSettings, "playerId"> & {
	playerId: number | string | undefined;
})
{
	return stored.id === draft.id && stored.playerId === draft.playerId &&
		stored.name === draft.name.trim() && stored.kind === draft.kind;
}

async function applyStats(
	client: PoolClient,
	roundId: number,
	stats: StatSettings[],
	current: StoredStat[],
	newPlayers: Map<string, number>,
): Promise<Result>
{
	const { rows: players } = await client.query<{
		id: number;
	}>("SELECT id FROM round_players WHERE round_id = $1", [roundId]);
	const resolved = stats.map((stat) => ({
		...stat,
		playerId: typeof stat.playerId === "string" ? newPlayers.get(stat.playerId) : stat.playerId,
	}));

	if (resolved.some((stat) => !players.some((player) => player.id === stat.playerId) ||
		(stat.id !== null && !current.some((stored) => sameStat(stored, stat)))))
	{
		return {
			ok: false,
			error: "Invalid stat settings. Stats must belong to this player; saved names and types cannot be edited.",
		};
	}

	const keptIds = resolved.flatMap((stat) => stat.id === null ? [] : [stat.id]);
	await client.query(
		"DELETE FROM round_player_stats WHERE round_id = $1 AND NOT (id = ANY($2::int[]))",
		[roundId, keptIds],
	);
	const positions = new Map<number, number>();

	for (const stat of current.filter((stat) => keptIds.includes(stat.id)))
	{
		const playerId = Number(stat.playerId);
		positions.set(playerId, Math.max(positions.get(playerId) ?? 0, stat.position));
	}

	for (const stat of resolved)
	{
		if (stat.id !== null)
		{
			continue;
		}

		const playerId = stat.playerId;

		if (playerId === undefined)
		{
			throw new Error("Validated stat has no player.");
		}

		const position = (positions.get(playerId) ?? 0) + 1;
		await client.query(
			"INSERT INTO round_player_stats (round_id, player_id, position, name, kind) VALUES ($1, $2, $3, $4, $5)",
			[roundId, playerId, position, stat.name.trim(), stat.kind],
		);
		positions.set(playerId, position);
	}

	return {
		ok: true,
	};
}

async function applySettings(client: PoolClient, roundId: number, input: RoundSettingsInput): Promise<Result>
{
	const { rows: current } = await client.query<StoredGuest>(
		"SELECT id, position, name FROM round_players WHERE round_id = $1 AND position > 1 ORDER BY position",
		[roundId],
	);

	if (current.length !== input.initialPlayers.length || current.some((player) =>
		!input.initialPlayers.some((initial) => initial.id === player.id && initial.name.trim() === player.name)))
	{
		return {
			ok: false,
			error: "Round players changed elsewhere. Reload settings before saving to avoid overwriting those changes.",
		};
	}

	if (input.players.some((player) => player.id !== null && !current.some((guest) => guest.id === player.id)))
	{
		return {
			ok: false,
			error: "Guest not found. The round owner cannot be removed here.",
		};
	}

	if (input.players.some((player) => player.id !== null &&
		current.some((guest) => guest.id === player.id && guest.name !== player.name.trim())))
	{
		return {
			ok: false,
			error: "Player names cannot be edited. Remove the player and add them again with the intended name.",
		};
	}

	let currentStats: StoredStat[] = [];

	if (input.initialStats !== undefined)
	{
		const result = await client.query<StoredStat>(
			`SELECT id, player_id AS "playerId", position, name, kind FROM round_player_stats
			 WHERE round_id = $1 ORDER BY player_id, position`,
			[roundId],
		);
		currentStats = result.rows;
		const initial = input.initialStats;

		if (currentStats.length !== initial.length ||
			currentStats.some((stat) => !initial.some((entry) => sameStat(stat, entry))) ||
			currentStats.some((stat) =>
			{
				const savedOrder = currentStats.filter((entry) => entry.playerId === stat.playerId).map((entry) => entry.id);
				const initialOrder = initial.filter((entry) => entry.playerId === stat.playerId).map((entry) => entry.id);
				return savedOrder.join(",") !== initialOrder.join(",");
			}))
		{
			return {
				ok: false,
				error: "Round stats changed elsewhere. Reload settings before saving to avoid overwriting those changes.",
			};
		}
	}

	const keptIds = input.players.flatMap((player) => player.id === null ? [] : [player.id]);
	await client.query(
		"DELETE FROM round_players WHERE round_id = $1 AND position > 1 AND NOT (id = ANY($2::int[]))",
		[roundId, keptIds],
	);
	const positions = new Set(current.filter((player) => keptIds.includes(player.id)).map((player) => player.position));
	const newPlayers = new Map<string, number>();

	for (const player of input.players)
	{
		if (player.id !== null)
		{
			continue;
		}

		const position = [2, 3, 4].find((candidate) => !positions.has(candidate));

		if (!position)
		{
			throw new Error("No guest position available for validated round settings.");
		}

		const playerId = await addGuest(client, roundId, position, player.name);

		if (player.clientId !== undefined)
		{
			newPlayers.set(player.clientId, playerId);
		}

		positions.add(position);
	}

	if (input.stats !== undefined)
	{
		return applyStats(client, roundId, input.stats, currentStats, newPlayers);
	}

	return {
		ok: true,
	};
}

export async function saveRoundSettings(
	roundId: number,
	input: unknown,
	invalidate: (roundId: number) => void,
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

	if (!isId(roundId) || !isSettingsInput(input))
	{
		return {
			ok: false,
			error: "Invalid settings. Use up to 3 guests and player/stat names between 1 and 80 characters with valid stat types.",
		};
	}

	let client: PoolClient | undefined;
	let committed = false;

	try
	{
		client = await getDb().connect();
		await client.query("BEGIN");
		const round = await client.query(
			"SELECT id FROM golf_rounds WHERE id = $1 AND user_id = $2 AND finished_at IS NULL FOR UPDATE",
			[roundId, session.user.id],
		);
		const result: Result = round.rowCount ? await applySettings(client, roundId, input) : {
			ok: false,
			error: "This round is no longer active or is unavailable.",
		};

		if (!result.ok)
		{
			await client.query("ROLLBACK");
			return result;
		}

		await client.query("COMMIT");
		committed = true;
		invalidate(roundId);
		return result;
	}
	catch (error)
	{
		if (client && !committed)
		{
			await client.query("ROLLBACK");
		}

		console.error("Could not save round settings:", error);
		return {
			ok: false,
			error: committed
				? "Settings saved, but the page could not refresh. Reload to check the round."
				: "Settings not saved. Please try again.",
		};
	}
	finally
	{
		client?.release();
	}
}
