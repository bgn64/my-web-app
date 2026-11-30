/** Exposes round mutations as Server Actions and revalidates the affected play, history, scoring, and settings pages. */

"use server";

import { revalidatePath } from "next/cache";
import {
	closeRound as closeRoundOperation,
	saveScore as saveScoreOperation,
	startRound as startRoundOperation,
} from "./operations";
import type { Result } from "./operations";
import { saveRoundSettings as saveRoundSettingsOperation } from "./player-operations";
import type { RoundSettingsInput } from "./types";
import { saveStatValue as saveStatValueOperation } from "./stat-operations";

function invalidate(roundId: number)
{
	revalidatePath("/play");
	revalidatePath("/rounds");

	if (roundId)
	{
		revalidatePath(`/rounds/${roundId}`);
		revalidatePath(`/rounds/${roundId}/scorecard`);
		revalidatePath(`/rounds/${roundId}/settings`);
	}
}

export async function startRound(courseId: string): Promise<Result>
{
	return startRoundOperation(courseId, invalidate);
}

export async function saveScore(
	roundId: number,
	playerId: number,
	hole: number,
	strokes: number | null,
): Promise<Result>
{
	return saveScoreOperation(roundId, playerId, hole, strokes, invalidate);
}

export async function saveRoundSettings(roundId: number, input: RoundSettingsInput): Promise<Result>
{
	return saveRoundSettingsOperation(roundId, input, invalidate);
}

export async function saveStatValue(
	roundId: number,
	playerId: number,
	statId: number,
	hole: number,
	value: number | boolean | null,
): Promise<Result>
{
	return saveStatValueOperation(roundId, playerId, statId, hole, value, invalidate);
}

export async function closeRound(roundId: number, operation: "finish" | "discard"): Promise<Result>
{
	return closeRoundOperation(roundId, operation, invalidate);
}
