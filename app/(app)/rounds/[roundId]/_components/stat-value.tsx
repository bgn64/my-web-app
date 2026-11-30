type StatValueProps = {
	value: number | boolean | null;
};

export function StatValue({ value }: StatValueProps)
{
	if (value === null)
	{
		return <span aria-label="Not entered">&mdash;</span>;
	}

	if (typeof value === "number")
	{
		return <>{value}</>;
	}

	return (
		<span className={value ? "stat-true" : "stat-false"} aria-label={value ? "True" : "False"}>
			<svg
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d={value ? "M5 12l4 4L19 6" : "M6 6l12 12M6 18L18 6"} />
			</svg>
		</span>
	);
}
