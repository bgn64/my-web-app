/** Defines serializable results shared by round commands and their UI adapters. */

export type Result = {
	ok: true;
	roundId?: number;
} | {
	ok: false;
	error: string;
};

export type StartRoundResult = {
	ok: true;
	roundId: number;
} | {
	ok: false;
	error: string;
};
