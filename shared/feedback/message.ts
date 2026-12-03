/** Defines the feedback text limit and validates input before it is stored. */

export const MAX_FEEDBACK_LENGTH = 2_000;

export function parseFeedbackMessage(input: unknown)
{
	if (typeof input !== "string" || input.includes("\0"))
	{
		return {
			error: "Enter feedback as plain text.",
		};
	}

	const message = input.trim().replace(/\r\n?/g, "\n");

	if (!message)
	{
		return {
			error: "Enter your feedback before sending.",
		};
	}

	if ([...message].length > MAX_FEEDBACK_LENGTH)
	{
		return {
			error: "Feedback must be 2,000 characters or fewer.",
		};
	}

	return {
		message,
	};
}
