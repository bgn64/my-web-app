/**
 * Defines shared round, player-score, course-snapshot, and settings-draft contracts.
 * These types are safe to use in both server persistence and client scoring/settings UI.
 */

import type { NormalizedScorecard, ScorecardHole } from "../courses/types";

export type RoundHole = ScorecardHole & {
	strokes: number | null;
};

export type RoundPlayer = {
	id: number;
	position: number;
	name: string;
	isOwner: boolean;
	holes: RoundHole[];
};

export type GuestPlayerSettings = {
	id: number | null;
	name: string;
};

export type RoundSettingsInput = {
	initialPlayers: GuestPlayerSettings[];
	players: GuestPlayerSettings[];
};

export type GolfRound = {
	id: number;
	course_name: string;
	course_location: string;
	started_at: Date;
	finished_at: Date | null;
	players: RoundPlayer[];
	snapshot: RoundSnapshot;
};

export type RoundSnapshot = {
	version: 1;
	course: {
		name: string;
		location: string;
	};
	scorecard: NormalizedScorecard;
};
