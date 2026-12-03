/** Connects the feedback form to the authenticated write command. */

"use server";

import { sendFeedback } from "../../../server/feedback/commands";

export async function submitFeedback(_previous: Awaited<ReturnType<typeof sendFeedback>> | null, form: FormData)
{
	return sendFeedback(form.get("message"));
}
