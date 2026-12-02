/** Projects the current request's account identity into the provider-independent public session contract. */

import "server-only";

import { headers } from "next/headers";
import { auth } from "./auth";
import type { AccountSession } from "../../shared/accounts/types";

export async function getSession(): Promise<AccountSession | null>
{
	const session = await auth.api.getSession({
		headers: await headers(),
	});

	if (!session)
	{
		return null;
	}

	return {
		user: {
			id: session.user.id,
			name: session.user.name,
			email: session.user.email,
		},
	};
}

export async function requireSession(): Promise<AccountSession>
{
	const session = await getSession();

	if (!session)
	{
		throw new Error("Your session has expired. Please sign in again.");
	}

	return session;
}
