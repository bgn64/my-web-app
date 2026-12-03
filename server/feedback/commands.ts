/** Records new feedback under the account authenticated for the current request. */

import "server-only";

import { getSession } from "../accounts/queries";
import { getDb } from "../db";
import { parseFeedbackMessage } from "../../shared/feedback/message";

type SendFeedbackResult = { ok: true } | { ok: false; error: string };

export async function sendFeedback(input: unknown): Promise<SendFeedbackResult>
{
	const parsed = parseFeedbackMessage(input);

	try
	{
		const session = await getSession();

		if (!session)
		{
			return {
				ok: false,
				error: "Your session has expired. Sign in again before sending feedback.",
			};
		}

		if (parsed.error !== undefined)
		{
			return {
				ok: false,
				error: parsed.error,
			};
		}

		await getDb().query("INSERT INTO feedback (user_id, message) VALUES ($1, $2)", [
			session.user.id,
			parsed.message,
		]);

		return {
			ok: true,
		};
	}
	catch (error)
	{
		// PostgreSQL diagnostics can include the submitted row.
		const code = error instanceof Error && "code" in error ? error.code : undefined;
		console.error("Could not save feedback.", typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "");
		return {
			ok: false,
			error: "Feedback could not be sent. Please try again.",
		};
	}
}
