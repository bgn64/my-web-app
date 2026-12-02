/** Validates, summarizes, and immutably updates round stats in either runtime. */

import type { RoundStat, StatKind } from "./types";

export function isStatKind(value: unknown): value is StatKind
{
	return value === "numeric" || value === "boolean";
}

export function isStatName(value: unknown): value is string
{
	return typeof value === "string" && Array.from(value.trim()).length >= 1 &&
		Array.from(value.trim()).length <= 80;
}

export function isStatValue(kind: StatKind, value: unknown): value is number | boolean | null
{
	return value === null || (kind === "boolean" ? typeof value === "boolean" :
		typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99);
}

/** A subtotal is available only when every hole in this segment has an entered value. */
export function summarizeStat(stat: RoundStat, holeNumbers: readonly number[]): number | null
{
	const values = holeNumbers.map((number) => stat.values.find((entry) => entry.hole_number === number)?.value);

	if (!values.length || values.some((value) => value === null || value === undefined))
	{
		return null;
	}

	return values.reduce<number>((sum, value) => sum + Number(value), 0);
}

export function updateStatValue(stat: RoundStat, hole: number, value: number | boolean | null): RoundStat
{
	if (!isStatValue(stat.kind, value) || !stat.values.some((entry) => entry.hole_number === hole))
	{
		throw new Error("Invalid stat value or hole.");
	}

	if (stat.kind === "numeric" && (value === null || typeof value === "number"))
	{
		return {
			...stat,
			values: stat.values.map((entry) => entry.hole_number === hole ? {
				...entry,
				value,
			} : entry),
		};
	}

	if (stat.kind === "boolean" && (value === null || typeof value === "boolean"))
	{
		return {
			...stat,
			values: stat.values.map((entry) => entry.hole_number === hole ? {
				...entry,
				value,
			} : entry),
		};
	}

	throw new Error("Stat value does not match its type.");
}
