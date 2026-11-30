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
	stats: RoundStat[];
};

export type StatKind = "numeric" | "boolean";

export type RoundStat = {
	id: number;
	name: string;
	position: number;
} & ({
	kind: "numeric";
	values: {
		hole_number: number;
		value: number | null;
	}[];
} | {
	kind: "boolean";
	values: {
		hole_number: number;
		value: boolean | null;
	}[];
});

export type StatSettings = {
	id: number | null;
	playerId: number | string;
	name: string;
	kind: StatKind;
};

export type GuestPlayerSettings = {
	id: number | null;
	name: string;
	clientId?: string;
};

export type RoundSettingsInput = {
	initialPlayers: GuestPlayerSettings[];
	players: GuestPlayerSettings[];
	initialStats?: StatSettings[];
	stats?: StatSettings[];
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
