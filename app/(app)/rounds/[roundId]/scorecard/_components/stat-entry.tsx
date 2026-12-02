/** Coordinates route UI using shared resource models and application adapters. */

import type { RoundStat } from "../../../../../../shared/rounds/types";
import type { MouseEvent } from "react";
import { StatValue } from "../../_components/stat-value";

type StatEntryProps = {
	stat: RoundStat;
	hole: number;
	onSave: (statId: number, value: number | boolean | null) => void;
};

export function StatEntry({ stat, hole, onSave }: StatEntryProps)
{
	const value = stat.values.find((entry) => entry.hole_number === hole)?.value ?? null;
	const isAtLimit = stat.kind === "numeric" && value === 99;
	const labelId = `stat-entry-${stat.id}`;
	const valueId = `${labelId}-value`;
	const limitId = `${labelId}-limit`;
	let action = `Enter ${stat.name}`;

	if (value !== null)
	{
		action = stat.kind === "numeric" ? `Increase ${stat.name}` : `Toggle ${stat.name}`;
	}

	function handleClear(event: MouseEvent<HTMLButtonElement>)
	{
		const activationButton = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(".stat-entry-value");
		onSave(stat.id, null);
		requestAnimationFrame(() =>
		{
			activationButton?.focus({
				preventScroll: true,
			});
		});
	}

	function handleActivate()
	{
		if (stat.kind === "numeric")
		{
			if (typeof value === "number" && value >= 99)
			{
				return;
			}

			onSave(stat.id, value === null ? 0 : Number(value) + 1);
		}
		else
		{
			onSave(stat.id, value === null ? true : !value);
		}
	}

	return (
		<div className="stat-entry">
			<span id={labelId} className="stat-entry-name">{stat.name}</span>
			<div className="stat-entry-controls">
				<button
					type="button"
					className="stat-entry-value"
					aria-label={`${action} on hole ${hole}`}
					aria-describedby={isAtLimit ? `${valueId} ${limitId}` : valueId}
					data-entered={value !== null || undefined}
					disabled={isAtLimit}
					onClick={handleActivate}
				>
					<span id={valueId}>
						<StatValue value={value} />
					</span>
				</button>
				{value !== null && (
					<button
						type="button"
						className="stat-entry-clear text-button"
						aria-label={`Clear ${stat.name} on hole ${hole}`}
						title="Clear stat"
						onClick={handleClear}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
							<path d="M6 6l12 12M6 18L18 6" />
						</svg>
					</button>
				)}
			</div>
			{isAtLimit && <span className="stat-entry-limit" id={limitId}>Maximum 99; clear to reset.</span>}
		</div>
	);
}
