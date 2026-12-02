/** Defines readonly public catalog and scorecard models without provider or storage representations. */

export type Yardage = {
	readonly name: string;
	readonly yards: number;
};

export type ScorecardHole = {
	readonly hole_number: number;
	readonly par: number;
	readonly handicap: number;
	readonly yardages: readonly Yardage[];
};

export type Course = {
	readonly id: number;
	readonly name: string;
	readonly location: string;
};

export type CourseCatalogPage = {
	readonly courses: readonly Course[];
	readonly total: number;
	readonly query: string;
	readonly page: number;
};

export type TeeRating = {
	readonly key: string;
	readonly gender: string | null;
	readonly color: string | null;
	readonly courseRating: number | null;
	readonly slope: number | null;
	readonly par: number | null;
	readonly reportedYards: number | null;
};

export type PhysicalTee = {
	readonly key: string;
	readonly name: string;
	readonly playable: boolean;
	readonly totalYards: number | null;
	readonly yardages: Readonly<Record<string, number>>;
	readonly ratings: readonly TeeRating[];
};

export type NormalizedScorecard = {
	readonly holeCount: number;
	readonly totalPar: number;
	readonly holes: readonly ScorecardHole[];
	readonly tees: readonly PhysicalTee[];
};

export type CourseScorecard = NormalizedScorecard & {
	readonly id: number;
	readonly externalId: string;
	readonly name: string;
	readonly location: string;
	readonly warnings: readonly string[];
};
