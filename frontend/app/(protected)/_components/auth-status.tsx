"use client";

import { useRef, useState } from "react";
import { authClient } from "../../_lib/auth-client";
import { Icon } from "../../_components/icon";

export function AuthStatus({ username }: { username: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  async function logout() {
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setError(result.error.message || "Logout failed. Please try again.");
        return;
      }
      window.location.replace("/login");
    } catch (error) {
      console.error("Logout request failed:", error);
      setError("Unable to log out. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="account" onKeyDown={(event) => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    }}>
      {open && <div className="account-panel">
        <p className="account-name">{username}</p>
        <button disabled={pending} onClick={logout}>{pending ? "Logging out..." : "Log out"}</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div>}
      <button ref={trigger} className="avatar" aria-label={`Account: ${username}`} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="user" /></button>
    </div>
  );
}
