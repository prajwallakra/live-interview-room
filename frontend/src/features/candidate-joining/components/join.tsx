"use client";

import { useEffect, useState } from "react";
import { onSessionChange } from "@/features/authentication/services/auth-storage";
import { Brand } from "@/shared/components/brand";
import { InvitationErrorView } from "./invitation-error";
import { InvitationError, resolveInvitation, joinInvitation } from "../services/invitation.api";

function message(error: unknown) {
  if (error instanceof DOMException) return "Allow session storage in this tab and retry.";
  if (error instanceof InvitationError && error.status === 410)
    return "This link is invalid, expired, or already used, or the interview has closed. If you joined earlier, return to your original room tab. Otherwise, contact the interviewer.";
  if (error instanceof TypeError || error instanceof SyntaxError)
    return "Connection interrupted. Retry in this tab to keep your place.";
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
        } else if (destination.role === "guest") {
          window.location.replace("/room/" + destination.interviewId);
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
    const name = String(new FormData(event.currentTarget).get("displayName") || "").trim();
    if (!name || name.length > 80) {
      setError("Enter a display name of 1–80 characters.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = await joinInvitation(token, name);
      window.location.replace("/room/" + id);
    } catch (error) {
      setError(message(error));
      if (error instanceof InvitationError && error.status === 410) setReady(false);
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-7 flex justify-center">
          <Brand />
        </div>
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
          {!ready ? (
            error ? (
              <InvitationErrorView message={error} />
            ) : (
              <p role="status">Checking invitation…</p>
            )
          ) : (
            <>
              <p className="mb-3 text-xs font-semibold tracking-widest text-blue-700 uppercase">
                Candidate access
              </p>
              <h1>Join interview</h1>
              <p className="lead">Enter the name your interviewer will see. No account needed.</p>
              <form onSubmit={submit}>
                <label>
                  Display name
                  <span className="field">
                    <input
                      name="displayName"
                      autoComplete="name"
                      placeholder="Your name"
                      required
                      maxLength={80}
                      readOnly={busy}
                    />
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
              <p className="mt-6 border-t border-slate-100 pt-5 text-sm leading-6 text-slate-600">
                This link works once. Join near your start time and keep this tab open to reconnect.
              </p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
