"use client";

import { useEffect, useState } from "react";
import { onSessionChange } from "@/features/authentication/services/auth-storage";
import { resolveInvitation, joinInvitation } from "../services/invitation.api";

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "Couldn’t reach the interview service.";
}

export function Join({ token }: { token: string }) {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const unsubscribe = onSessionChange(() => window.location.reload());
    resolveInvitation(token, controller.signal)
      .then((destination) => {
        if (controller.signal.aborted) return;
        if (destination.role === "interviewer") {
          window.location.replace("/interviews/" + destination.interviewId);
        } else {
          setReady(true);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(message(error));
      });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [token]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const name = String(new FormData(event.currentTarget).get("displayName") || "");
    setBusy(true);
    setError("");
    try {
      const id = await joinInvitation(token, name);
      window.location.replace("/room/" + id);
    } catch (error) {
      setError(message(error));
      setBusy(false);
    }
  }

  if (!ready)
    return (
      <main className="mx-auto max-w-md px-6 py-20">
        {error ? (
          <p role="alert">
            {error}{" "}
            <button className="text-link" onClick={() => window.location.reload()}>
              Retry
            </button>
          </p>
        ) : (
          <p role="status">Checking invitation…</p>
        )}
      </main>
    );
  return (
    <main className="mx-auto max-w-md px-6 py-20">
      <h1>Join interview</h1>
      <p className="lead">
        Join near your start time. This invitation works once and your session starts immediately. Keep
        this tab open to reconnect.
      </p>
      <form onSubmit={submit}>
        <label>
          Display name
          <span className="field">
            <input name="displayName" required maxLength={80} />
          </span>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Joining…" : "Join interview"}
        </button>
      </form>
    </main>
  );
}
