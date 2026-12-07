"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "../_lib/auth-client";
import { Icon } from "./icon";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const registering = mode === "register";
  const router = useRouter();
  const { data: session, isPending, error: sessionError, refetch } = authClient.useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (session && !sessionError) router.replace("/budget");
  }, [session, sessionError, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "");
    const password = String(form.get("password") ?? "");
    setPending(true);
    setError(null);

    try {
      const result = registering
        ? await authClient.signUp.email({
            email: String(form.get("email") ?? ""),
            username,
            name: username,
            password,
          })
        : await authClient.signIn.username({ username, password });

      if (result.error) {
        setError(result.error.message || "Authentication failed. Please try again.");
        return;
      }
      router.replace("/budget");
    } catch (error) {
      console.error("Authentication request failed:", error);
      setError("Unable to reach the authentication service. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const inputClass = "auth-input";

  if (sessionError) return <main className="session-screen"><p role="alert">Unable to load your session.</p><button onClick={() => void refetch()}>Retry</button></main>;
  if (isPending || session) return <main className="session-screen" role="status">Checking your session...</main>;

  return (
    <main className="auth-screen"><div className="auth-card">
      <div className="auth-brand"><Icon name="logo" /><span>A little clarity for your money.</span></div>
      <h1 className="text-2xl font-semibold">{registering ? "Create account" : "Log in"}</h1>
      <form onSubmit={submit} aria-busy={pending} className="flex flex-col gap-4">
        <fieldset disabled={pending} className="flex flex-col gap-4 disabled:opacity-60">
          {registering && (
            <label className="flex flex-col gap-1">
              Email
              <input className={inputClass} name="email" type="email" autoComplete="email" required />
            </label>
          )}
          <label className="flex flex-col gap-1">
            Username
            <input
              className={inputClass}
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              minLength={registering ? 3 : undefined}
              maxLength={registering ? 30 : undefined}
              pattern={registering ? "[a-zA-Z0-9_.]+" : undefined}
              aria-describedby={registering ? "username-help" : undefined}
              required
            />
          </label>
          {registering && (
            <p id="username-help" className="text-sm text-zinc-600 dark:text-zinc-400">
              3-30 letters, numbers, underscores, or dots. Usernames are not case-sensitive.
            </p>
          )}
          <label className="flex flex-col gap-1">
            Password
            <input
              className={inputClass}
              name="password"
              type="password"
              autoComplete={registering ? "new-password" : "current-password"}
              minLength={registering ? 8 : undefined}
              maxLength={128}
              required
            />
          </label>
          {registering && <p className="text-sm">Use 8-128 characters for your password.</p>}
          <button className="primary" type="submit">
            {pending ? "Please wait..." : registering ? "Create account" : "Log in"}
          </button>
        </fieldset>
        {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
      </form>
      <p>
        {registering ? "Already have an account? " : "Need an account? "}
        <Link className="underline" href={registering ? "/login" : "/register"}>
          {registering ? "Log in" : "Create account"}
        </Link>
      </p>
    </div></main>
  );
}
