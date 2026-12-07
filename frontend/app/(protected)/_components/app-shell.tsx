"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { authClient } from "../../_lib/auth-client";
import { AuthStatus } from "./auth-status";
import { Icon } from "../../_components/icon";

export function AppShell({ children }: { children: ReactNode }) {
  const { data: session, isPending, error, refetch } = authClient.useSession();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!isPending && !error && !session) router.replace("/login");
  }, [isPending, error, session, router]);

  if (error) return <main className="session-screen"><p role="alert">Unable to load your session.</p><button onClick={() => void refetch()}>Retry</button></main>;
  if (isPending || !session) return <main className="session-screen" role="status">Checking your session...</main>;
  return (
    <div key={session.user.id} className="app-shell">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <aside className="sidebar">
        <Link href="/budget" className="app-logo" aria-label="Budget app"><Icon name="logo" /></Link>
        <nav aria-label="Main navigation">
          <Link href="/budget" className={`nav-link ${pathname === "/budget" ? "active" : ""}`} aria-current={pathname === "/budget" ? "page" : undefined} title="Budget"><Icon name="budget" /><span>Budget</span></Link>
          <Link href="/transactions" className={`nav-link ${pathname === "/transactions" ? "active" : ""}`} aria-current={pathname === "/transactions" ? "page" : undefined} title="Transactions"><Icon name="transactions" /><span>Transactions</span></Link>
        </nav>
        <AuthStatus username={session.user.displayUsername || session.user.username || session.user.name} />
      </aside>
      <main id="main-content" className="app-content">{children}</main>
    </div>
  );
}
