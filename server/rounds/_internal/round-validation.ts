/** Shares primitive validation rules between stored snapshot parsing and round-result mapping. */

export const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);

export const integer = (value: unknown, min: number, max: number): value is number =>
	typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

export const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
