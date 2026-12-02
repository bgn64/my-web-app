/** Defines the readonly account identity exposed by resource queries, independent of the auth provider. */

export type Account = {
	readonly id: string;
	readonly name: string;
	readonly email: string;
};

export type AccountSession = {
	readonly user: Account;
};
