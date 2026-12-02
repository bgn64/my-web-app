/** Applies page-level sign-in redirects while account queries own session lookup. */

import "server-only";

import { redirect } from "next/navigation";
import { getSession } from "../../server/accounts/queries";

export async function requireUser(next = "/play")
{
	const session = await getSession();

	if (!session)
	{
		redirect(`/sign-in?next=${encodeURIComponent(next)}`);
	}

	return session.user;
}
