"use client";

import Link from "next/link";
import { useState } from "react";
import { authClient } from "../_lib/auth-client";

export function AuthStatus() {
  const { data: session, isPending, error: sessionError, refetch } = authClient.useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logout() {
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setError(result.error.message || "Logout failed. Please try again.");
      }
    } catch (error) {
      console.error("Logout request failed:", error);
      setError("Unable to log out. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <header className="border-b border-zinc-300 px-6 py-4 dark:border-zinc-700">
      <nav aria-label="Account" className="mx-auto flex max-w-5xl flex-wrap items-center gap-4">
        <Link href="/" className="mr-auto font-semibold">Home</Link>
        {isPending ? (
          <span role="status">Checking session...</span>
        ) : sessionError ? (
          <div role="alert">
            Unable to load your session.{" "}
            <button type="button" className="underline" onClick={() => void refetch()}>Retry</button>
          </div>
        ) : session ? (
          <>
            <span>Signed in as {session.user.displayUsername || session.user.username}</span>
            <button type="button" disabled={pending} className="underline disabled:opacity-60" onClick={logout}>
              {pending ? "Logging out..." : "Log out"}
            </button>
          </>
        ) : (
          <>
            <Link href="/login" className="underline">Log in</Link>
            <Link href="/register" className="underline">Create account</Link>
          </>
        )}
        {error && <p role="alert" className="w-full text-red-700 dark:text-red-400">{error}</p>}
      </nav>
    </header>
  );
}
