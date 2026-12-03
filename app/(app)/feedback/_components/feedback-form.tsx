/** Keeps the feedback draft visible while submitting and when a submission fails. */

"use client";

import { useActionState, useContext, useEffect, useState } from "react";
import { MAX_FEEDBACK_LENGTH } from "../../../../shared/feedback/message";
import { FeedbackSentContext } from "../../_components/app-shell";
import { submitFeedback } from "../actions";

export function FeedbackForm()
{
	const [message, setMessage] = useState("");
	const [result, formAction, isPending] = useActionState(submitFeedback, null);
	const handleFeedbackSent = useContext(FeedbackSentContext);
	const hasSent = result?.ok === true;
	const error = result?.ok === false ? result.error : null;

	useEffect(() =>
	{
		if (hasSent)
		{
			handleFeedbackSent();
		}
	}, [hasSent, handleFeedbackSent]);

	return (
		<form action={formAction} className="page">
			<label className="sr-only" htmlFor="feedback-message">Feedback</label>
			<textarea
				className="feedback-message"
				id="feedback-message"
				name="message"
				placeholder={`Enter your feedback (up to ${MAX_FEEDBACK_LENGTH.toLocaleString("en-US")} characters)`}
				value={message}
				onChange={(event) => setMessage(event.target.value)}
				aria-describedby={error ? "feedback-error" : undefined}
				required
				readOnly={isPending || hasSent}
			/>
			{error && <p className="feedback-error" id="feedback-error" role="alert">{error}</p>}
			<footer className="bottom-nav" aria-label="Feedback controls">
				<div className="nav-inner">
					<button
						className="button button-primary full-width"
						type="submit"
						disabled={isPending || hasSent}
					>
						{isPending ? "Sending\u2026" : "Send"}
					</button>
				</div>
			</footer>
		</form>
	);
}
