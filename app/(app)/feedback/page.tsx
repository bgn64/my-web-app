/** Opens the feedback form only for a signed-in user. */

import { requireUser } from "../../_lib/session";
import { FeedbackForm } from "./_components/feedback-form";

export default async function FeedbackPage()
{
	await requireUser("/feedback");

	return <FeedbackForm />;
}
