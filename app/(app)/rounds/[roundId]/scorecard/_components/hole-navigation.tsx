/**
 * Displays current-hole details with previous/next controls on the scoring screen.
 * The editor reuses HoleInfo without navigation buttons.
 */

import type { RefObject } from "react";
import type { RoundHole } from "../../../../../../shared/rounds/types";

type HoleInfoProps = {
	hole: RoundHole;
	titleRef?: RefObject<HTMLHeadingElement | null>;
	titleId?: string;
};

export function HoleInfo({ hole, titleRef, titleId }: HoleInfoProps)
{
	return (
		<div className="hole-navigation-info" aria-live="polite" aria-atomic="true">
			<h2 className="hole-number" ref={titleRef} id={titleId} tabIndex={titleRef ? -1 : undefined}>
				Hole {hole.hole_number}
			</h2>
			<span>Par {hole.par} · HCP {hole.handicap}</span>
		</div>
	);
}

type HoleNavigationProps = {
	hole: RoundHole;
	canGoPrevious: boolean;
	canGoNext: boolean;
	onChangeHole: (offset: -1 | 1) => void;
};

export function HoleNavigation({ hole, canGoPrevious, canGoNext, onChangeHole }: HoleNavigationProps)
{
	return (
		<div className="hole-navigation" role="group" aria-label="Hole navigation">
			<button
				type="button"
				className="button button-secondary"
				aria-label="Previous hole"
				disabled={!canGoPrevious}
				onClick={() => onChangeHole(-1)}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
					<path d="m15 6-6 6 6 6" />
				</svg>
			</button>
			<HoleInfo hole={hole} />
			<button
				type="button"
				className="button button-secondary"
				aria-label="Next hole"
				disabled={!canGoNext}
				onClick={() => onChangeHole(1)}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
					<path d="m9 6 6 6-6 6" />
				</svg>
			</button>
		</div>
	);
}
