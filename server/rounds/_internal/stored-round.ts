/** Describes the private SQL projection used to assemble round resource read models. */

import type { StatKind } from "../../../shared/rounds/types";

export type StoredRound = {
	id: number;
	started_at: Date;
	finished_at: Date | null;
	snapshot: unknown;
	players: {
		id: number;
		position: number;
		name: string;
	}[];
	scores: {
		player_id: number;
		hole_number: number;
		strokes: number | null;
	}[];
	stats: {
		id: number;
		player_id: number;
		position: number;
		name: string;
		kind: StatKind;
	}[];
	stat_values: {
		stat_id: number;
		player_id: number;
		hole_number: number;
		kind: StatKind;
		numeric_value: number | null;
		boolean_value: boolean | null;
	}[];
};
