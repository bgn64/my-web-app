/** Adapts round commands to Server Actions and refreshes affected pages only after successful writes. */

"use server";

import { revalidatePath } from "next/cache";
import {
	closeRound as closeRoundCommand,
	saveRoundSettings as saveRoundSettingsCommand,
	saveScore as saveScoreCommand,
	saveStatValue as saveStatValueCommand,
	startRound as startRoundCommand,
} from "../../server/rounds/commands";
import type { Result } from "../../shared/rounds/result";
import type { RoundSettingsInput } from "../../shared/rounds/types";

function refreshRound(result: Result, roundId: number, error: string): Result
{
	if (!result.ok)
	{
		return result;
	}

	try
	{
		revalidatePath("/play");
		revalidatePath("/rounds");
		revalidatePath(`/rounds/${roundId}`);
		revalidatePath(`/rounds/${roundId}/scorecard`);
		revalidatePath(`/rounds/${roundId}/settings`);
		return result;
	}
	catch (cause)
	{
		console.error("Round saved, but page refresh failed:", cause);
		return {
			ok: false,
			error,
		};
	}
}

export async function startRound(courseId: string): Promise<Result>
{
	const result = await startRoundCommand(courseId);
	return refreshRound(result, result.ok ? result.roundId : 0,
		"Round started, but the page could not refresh. Reload to resume the round.");
}

export async function saveScore(
	roundId: number,
	playerId: number,
	hole: number,
	strokes: number | null,
): Promise<Result>
{
	const result = await saveScoreCommand(roundId, playerId, hole, strokes);
	return refreshRound(result, roundId, "Score saved, but the page could not refresh. Reload to check the round.");
}

export async function saveRoundSettings(roundId: number, input: RoundSettingsInput): Promise<Result>
{
	const result = await saveRoundSettingsCommand(roundId, input);
	return refreshRound(result, roundId, "Settings saved, but the page could not refresh. Reload to check the round.");
}

export async function saveStatValue(
	roundId: number,
	playerId: number,
	statId: number,
	hole: number,
	value: number | boolean | null,
): Promise<Result>
{
	const result = await saveStatValueCommand(roundId, playerId, statId, hole, value);
	return refreshRound(result, roundId, "Stat saved, but the page could not refresh. Reload to check the round.");
}

export async function closeRound(roundId: number, operation: "finish" | "discard"): Promise<Result>
{
	const result = await closeRoundCommand(roundId, operation);
	return refreshRound(result, roundId, "Round closed, but the page could not refresh. Reload to check your rounds.");
}
