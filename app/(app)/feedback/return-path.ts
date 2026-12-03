/** Restricts feedback return navigation to screens within the signed-in app. */

export function getFeedbackReturnPath(value: string | null): string
{
	if (!value || /[\u0000-\u0020\u007f#]/.test(value))
	{
		return "/play";
	}

	const [path] = value.split("?", 1);
	const isPlay = path === "/play" || path === "/play/courses";
	const isRounds = /^\/rounds(?:\/[1-9]\d*(?:\/(?:scorecard|settings))?)?$/.test(path);

	return isPlay || isRounds ? value : "/play";
}
