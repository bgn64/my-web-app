/** Displays score-save errors and a retry control in the scoring screen and editor. */

type ScoreSaveStatusProps = {
	error: string | null;
	onRetry: () => void;
	disabled?: boolean;
};

export function ScoreSaveStatus({ error, onRetry, disabled }: ScoreSaveStatusProps)
{
	if (!error)
	{
		return null;
	}

	return (
		<p className="save-status error-message" role="alert">
			{error}{" "}
			<button type="button" className="inline-button" disabled={disabled} onClick={onRetry}>
				Retry
			</button>
		</p>
	);
}
