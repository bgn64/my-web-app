/** Renders a golfer's initials and name with optional supporting content for scoring, settings, and round summaries. */

import type { ReactNode } from "react";
import { getPlayerInitials } from "../../../../_components/player-initials";

type PlayerIdentityProps = {
	playerName: string;
	children?: ReactNode;
};

export function PlayerIdentity({ playerName, children }: PlayerIdentityProps)
{
	return (
		<>
			<span className="avatar" aria-hidden="true">
				{getPlayerInitials(playerName) || "A"}
			</span>
			<div className="player-score-copy">
				<h2 title={playerName}>{playerName}</h2>
				{children}
			</div>
		</>
	);
}
