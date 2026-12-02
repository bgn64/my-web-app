/**
 * Defines readonly public round models and writable settings-input contracts.
 * Storage representations and validation belong to the server resource.
 */

import type { NormalizedScorecard, ScorecardHole } from "../courses/types";

export type RoundHole = ScorecardHole & {
	readonly strokes: number | null;
};

export type RoundPlayer = {
	readonly id: number;
	readonly position: number;
	readonly name: string;
	readonly isOwner: boolean;
	readonly holes: readonly RoundHole[];
	readonly stats: readonly RoundStat[];
};

export type StatKind = "numeric" | "boolean";

export type RoundStat = {
	readonly id: number;
	readonly name: string;
	readonly position: number;
} & ({
	readonly kind: "numeric";
	readonly values: readonly {
		readonly hole_number: number;
		readonly value: number | null;
	}[];
} | {
	readonly kind: "boolean";
	readonly values: readonly {
		readonly hole_number: number;
		readonly value: boolean | null;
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
	readonly id: number;
	readonly course_name: string;
	readonly course_location: string;
	readonly started_at: Date;
	readonly finished_at: Date | null;
	readonly players: readonly RoundPlayer[];
	readonly snapshot: RoundSnapshot;
};

export type RoundSnapshot = {
	readonly version: 1;
	readonly course: {
		readonly name: string;
		readonly location: string;
	};
	readonly scorecard: NormalizedScorecard;
};
