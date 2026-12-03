/**
 * Provides the authenticated app shell with account controls and route-aware navigation.
 * Scoring, settings, and feedback pages supply their own footer controls.
 */

"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useEffect, useState } from "react";
import { LogoutButton } from "./logout-button";
import { Brand } from "../../_components/brand";
import { getPlayerInitials } from "../../_components/player-initials";
import { getFeedbackReturnPath } from "../feedback/return-path";

export const FeedbackSentContext = createContext<() => void>(() =>
{
	throw new Error("The feedback form requires the authenticated app shell.");
});

type IconProps = {
	name: "play" | "rounds" | "back";
};

function Icon({ name }: IconProps)
{
	if (name === "play")
	{
		return (
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
				<path d="M5 21h14M8 21V4l9 3-9 4" />
				<circle cx="17.5" cy="18" r="2" />
			</svg>
		);
	}

	if (name === "rounds")
	{
		return (
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
				<rect x="4" y="3" width="16" height="18" rx="2" />
				<path d="M8 8h8M8 12h8M8 16h5" />
			</svg>
		);
	}

	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
			<path d="M19 12H5m7-7-7 7 7 7" />
		</svg>
	);
}

type AppShellProps = {
	children: React.ReactNode;
	name: string;
	email: string;
};

export function AppShell({ children, name, email }: AppShellProps)
{
	const path = usePathname();
	const searchParams = useSearchParams();
	const router = useRouter();
	const [showFeedbackConfirmation, setShowFeedbackConfirmation] = useState(false);
	const isFeedback = path === "/feedback";
	const returnPath = getFeedbackReturnPath(searchParams.get("returnTo"));
	const query = searchParams.toString();
	const feedbackHref = `/feedback?returnTo=${encodeURIComponent(query ? `${path}?${query}` : path)}`;
	const scorecard = path.endsWith("/scorecard");
	const settings = path.endsWith("/settings") && path.startsWith("/rounds/");
	const playActive = path.startsWith("/play") || scorecard || settings;
	let back: string | null = null;
	let title: string | null = null;

	const handleFeedbackSent = useCallback(() =>
	{
		setShowFeedbackConfirmation(true);
		router.replace(returnPath);
	}, [router, returnPath]);

	useEffect(() =>
	{
		if (!showFeedbackConfirmation || isFeedback)
		{
			return;
		}

		const timeout = window.setTimeout(() => setShowFeedbackConfirmation(false), 3500);
		return () => window.clearTimeout(timeout);
	}, [showFeedbackConfirmation, isFeedback]);

	if (path === "/play/courses")
	{
		back = "/play";
		title = "Choose a course";
	}
	else if (scorecard)
	{
		back = "/play";
		title = "Scorecard";
	}
	else if (settings)
	{
		const requestedHole = searchParams.get("hole") ?? "";
		const hole = /^(?:[1-9]|1[0-8])$/.test(requestedHole) ? requestedHole : "1";
		back = `${path.replace(/\/settings$/, "/scorecard")}?hole=${hole}`;
		title = "Round settings";
	}
	else if (path.startsWith("/rounds/"))
	{
		back = "/rounds";
		title = "Round details";
	}
	else if (path.startsWith("/rounds"))
	{
		title = "Rounds";
	}

	const initials = getPlayerInitials(name) || "A";

	return (
		<div className="app-shell">
			<header className="topbar">
				<div className="topbar-inner">
					<div className="header-title">
						{back ? (
							<Link className="back-button" href={back} aria-label="Go back">
								<Icon name="back" />
							</Link>
						) : !isFeedback && (
							<Brand />
						)}
						{isFeedback ? <h1 className="feedback-title">Send Feedback</h1> : title && <span>{title}</span>}
					</div>
					{isFeedback ? (
						<Link className="back-button" href={returnPath} aria-label="Go back" replace>
							<Icon name="back" />
						</Link>
					) : (
						<details className="account-menu">
							<summary aria-label="Account menu" className="avatar">{initials}</summary>
							<div className="account-popover">
								<span className="account-name">{name}</span>
								<span className="account-email">{email}</span>
								<Link
									className="menu-button account-feedback-link"
									href={feedbackHref}
									onNavigate={() => setShowFeedbackConfirmation(false)}
								>
									Send Feedback
								</Link>
								<LogoutButton />
							</div>
						</details>
					)}
				</div>
			</header>
			<main className="main-content">
				<div role="status">
					{showFeedbackConfirmation && !isFeedback && <p className="feedback-confirmation">Feedback sent.</p>}
				</div>
				<FeedbackSentContext value={handleFeedbackSent}>{children}</FeedbackSentContext>
			</main>
			{!scorecard && !settings && !isFeedback && (
				<nav className="bottom-nav" aria-label="Main navigation">
					<div className="nav-inner">
						<Link
							href="/play"
							className={playActive ? "nav-link active" : "nav-link"}
							aria-current={playActive ? "page" : undefined}
						>
							<Icon name="play" />
							<span>Play</span>
						</Link>
						<Link
							href="/rounds"
							className={!playActive && path.startsWith("/rounds") ? "nav-link active" : "nav-link"}
							aria-current={!playActive && path.startsWith("/rounds") ? "page" : undefined}
						>
							<Icon name="rounds" />
							<span>Rounds</span>
						</Link>
					</div>
				</nav>
			)}
		</div>
	);
}
