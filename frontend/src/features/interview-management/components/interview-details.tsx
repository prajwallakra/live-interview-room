"use client";

import { PrivateNotesPanel } from "@/features/private-notes/components/private-notes-panel";
import { ProblemStatement } from "./problem-statement";
import { Room } from "@/features/candidate-joining/components/room";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { interviewApi } from "@/features/interview-management/services/interview.api";

import { currentInvitation, forgetInvitation } from "../services/owner-invitation";
import { InterviewDialog } from "./interview-dialog";
import { CopyInvitation, InvitationPanel } from "./invitation-panel";
import { InterviewStatus, ReplayLink, invitations } from "./interview-status";
import { Icon } from "@/shared/components/icon";
import type { Interview, CreatedInterview } from "../types/interview.types";

function dateLabel(value?: string) {
  if (!value) return "Not scheduled";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}

export function InterviewDetails({ id }: { id: string }) {
  const [interview, setInterview] = useState<Interview | null>(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState<CreatedInterview>();
  const [regenerating, setRegenerating] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    interviewApi
      .get(id)
      .then(async (value) => {
        const link = await currentInvitation(value, controller.signal);
        if (active) {
          setInterview(value);
          setReplacement(link);
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load this interview.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [id]);

  // Refresh the link on returning from a tab that may have rotated it.
  useEffect(() => {
    if (!replacement || !interview) return;
    const controller = new AbortController();
    const refresh = async () => {
      const link = await currentInvitation(interview, controller.signal);
      if (!controller.signal.aborted && !link) {
        setReplacement(undefined);
        setSharing(false);
      }
    };
    window.addEventListener("focus", refresh);
    const expires = Date.parse(replacement.invitationExpiresAt ?? "");
    const ms = expires - Date.now();
    const timer =
      Number.isFinite(ms) && ms <= 2147483647
        ? window.setTimeout(
            () => {
              forgetInvitation(id);
              setReplacement(undefined);
              setSharing(false);
              setInterview((value) =>
                value?.invitationStatus === "pending"
                  ? { ...value, invitationStatus: "expired" }
                  : value,
              );
            },
            Math.max(0, ms),
          )
        : undefined;
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.clearTimeout(timer);
    };
  }, [id, replacement, interview]);

  const admitted = useCallback(
    (candidateName: string | null) => {
      if (candidateName === null) {
        // Another owner tab may have replaced the admission. Only the requesting
        // tab receives the raw link, and its response may arrive before this event.
        void interviewApi.get(id).then((latest) => {
          setInterview((current) =>
            current?.status === "NOT_STARTED" && current.invitationStatus === "consumed" &&
            latest.invitationStatus === "pending" ? latest : current,
          );
        }).catch(() => setError("Candidate access changed. Refresh the interview."));
        return;
      }
      forgetInvitation(id);
      setSharing(false);
      setInterview((current) =>
        current?.status === "NOT_STARTED" && current.invitationStatus !== "consumed"
          ? { ...current, candidateName, invitationStatus: "consumed" }
          : current,
      );
      setReplacement(undefined);
      setMessage("");
    },
    [id],
  );

  const lifecycle = useCallback((status: "LIVE" | "ENDED", at: string, problemStatement?: string) => {
    setInterview((current) => {
      if (!current || current.status === "ENDED" || current.status === "CANCELLED") return current;
      return status === "LIVE"
        ? { ...current, problemStatement: problemStatement ?? current.problemStatement, status, startedAt: at, invitationStatus: "consumed" }
        : { ...current, status, endedAt: at, invitationStatus: "revoked" };
    });
    setReplacement(undefined);
  }, []);

  async function transition(action: "start" | "end") {
    if (busy || !interview) return;
    if (
      action === "end" &&
      !window.confirm("End this interview for both participants? You cannot restart it.")
    )
      return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (action === "start") {
        // A new admission event deliberately omits session metadata.
        const current = interview.guestExpiresAt ? interview : await interviewApi.get(id);
        const remaining = Date.parse(current.guestExpiresAt ?? "") - Date.now();
        if (
          remaining > 0 &&
          remaining < current.durationMinutes * 60000 &&
          !window.confirm(
            "The candidate’s session expires before the full interview duration. Start anyway?",
          )
        )
          return;
      }
      const result = await interviewApi[action](id);
      setInterview((current) => (current?.status === "ENDED" ? current : result));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this interview.");
    } finally {
      setBusy(false);
    }
  }

  async function change(action: "cancel" | "replace") {
    if (busy || !interview) return;
    const cancelling = action === "cancel";
    if (
      !window.confirm(
        cancelling
          ? "Cancel this interview? Candidate access will end immediately."
          : interview.invitationStatus === "consumed"
            ? "Regenerate the invitation? The admitted candidate will be disconnected and lose access immediately. Their old link and session will no longer work."
            : "Replace this invitation? The old link will stop working immediately.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (cancelling) {
        setInterview(await interviewApi.cancel(id));
        forgetInvitation(id);
        setReplacement(undefined);
        setMessage("Interview cancelled.");
      } else {
        setRegenerating(true);
        const item = await interviewApi.regenerate(id, interview.invitationStatus === "consumed");
        setInterview(item);
        setReplacement(item);
        setMessage("The previous link is no longer valid.");
        setSharing(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this interview.");
    } finally {
      setRegenerating(false);
      setBusy(false);
    }
  }

  if (loading)
    return (
      <p className="mt-10 text-slate-500" role="status">
        Loading interview…
      </p>
    );
  if (error && !interview)
    return (
      <p className="error mt-10" role="alert">
        {error}{" "}
        <Link className="text-link" href="/dashboard">
          Return to dashboard
        </Link>
      </p>
    );
  if (!interview) return null;

  const scheduled = interview.status === "NOT_STARTED";
  const live = interview.status === "LIVE";
  // Keep the keyed panel outside Room so reconnecting or ending preserves the draft.
  const notes = (live || interview.status === "ENDED") && (
    <div key={interview.id} className={live ? "min-w-0 lg:col-span-full xl:col-span-1" : "min-w-0 lg:col-start-2"}>
      <PrivateNotesPanel interviewId={interview.id} ended={!live} />
    </div>
  );
  const room = (scheduled || live) && (
    <Room
      id={interview.id}
      onAdmission={admitted}
      onLifecycle={lifecycle}
      controls={
        live && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-slate-500">Invitations are locked during the interview.</span>
            <button
              className="rounded-xl bg-rose-700 px-5 py-3 text-sm font-semibold text-white hover:bg-rose-800"
              disabled={busy}
              onClick={() => void transition("end")}
            >
              {busy ? "Updating…" : "End Interview"}
            </button>
          </div>
        )
      }
    />
  );
  if (live)
    return (
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(280px,30%)_minmax(0,1fr)] xl:grid-cols-[minmax(280px,24%)_minmax(0,1fr)_minmax(320px,22%)] 2xl:gap-5">
        <div className="contents">{room}</div>
        {notes}
        {error && (
          <p className="error col-span-full" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  const share = scheduled && ["pending", "expired"].includes(interview.invitationStatus);
  const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7";
  const ready = interview.invitationStatus === "consumed";
  const facts = [
    ["Duration", interview.durationMinutes + (interview.durationMinutes === 1 ? " minute" : " minutes")],
    ["Language", interview.programmingLanguage],
    ["Scheduled", dateLabel(interview.scheduledAt)],
    ["Created", dateLabel(interview.createdAt)],
    ...(interview.startedAt ? [["Started", dateLabel(interview.startedAt)]] : []),
    ...(interview.endedAt ? [["Ended", dateLabel(interview.endedAt)]] : []),
  ];
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(350px,1fr)] lg:grid-rows-[auto_auto_1fr]">
      <div className="col-span-full">
        {room}
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                Interview details
              </span>
              <InterviewStatus status={interview.status} />
            </div>
            <h1 className="wrap-anywhere">{interview.title}</h1>
          </div>
          {scheduled && (
            <button
              disabled={busy}
              onClick={() => void change("cancel")}
              className="rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50"
            >
              Cancel interview
            </button>
          )}
          {interview.status === "ENDED" && <ReplayLink id={interview.id} />}
        </div>
        {error && (
          <p role="alert" className="error mb-4 rounded-xl bg-rose-50 p-4">
            {error}{" "}
            <button className="text-link" onClick={() => window.location.reload()}>
              Refresh
            </button>
          </p>
        )}
        {message && !sharing && (
          <p role="status" className="notice mb-4 rounded-xl bg-emerald-50 p-4">
            {message}
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-5 lg:row-span-2">
        <section className={card}>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-3 text-lg font-semibold">
              <span className="grid size-10 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
                <Icon name="link" />
              </span>
              Candidate invitation
            </h2>
            <span
              className={
                "rounded-full px-3 py-1 text-xs font-semibold " +
                (ready ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600")
              }
            >
              {invitations[interview.invitationStatus]}
            </span>
          </header>
          {share && (
            <>
              {replacement ? (
                <>
                  <p className="mt-5 text-sm leading-6 text-slate-600">
                    Share this private link with one candidate. No account is required.
                  </p>
                  <CopyInvitation key={replacement.invitationLink} interview={replacement} />
                </>
              ) : (
                <p className="mt-5 text-sm leading-6 text-slate-600">
                  {interview.invitationStatus === "expired"
                    ? "This invitation has expired."
                    : "The original link is unavailable in this tab."}{" "}
                  Regenerate a link to copy or email it. This will invalidate the previous link.
                </p>
              )}
              {interview.invitationExpiresAt && (
                <p className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                  <Icon name="clock" />
                  {interview.invitationStatus === "expired" ? "Expired" : "Expires"}{" "}
                  {dateLabel(interview.invitationExpiresAt)}
                </p>
              )}
            </>
          )}
          {!share && (
            <p className="mt-5 text-sm leading-6 text-slate-600">
              {ready
                ? "The invitation has been used. The candidate can reconnect from their original tab."
                : "This invitation is closed. Links can only be regenerated before the interview starts."}
            </p>
          )}
          {scheduled && (
            <div className="mt-6 flex flex-wrap items-center gap-5 border-t border-slate-100 pt-5">
              {share && replacement && (
                <button
                  className="flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800"
                  disabled={busy}
                  onClick={() => {
                    setMessage("");
                    setSharing(true);
                  }}
                >
                  <Icon name="email" />
                  Email invitation
                </button>
              )}
              <button
                className="text-link flex items-center gap-2 py-2"
                disabled={busy}
                onClick={() => void change("replace")}
              >
                <Icon name="refresh" />
                {regenerating ? "Regenerating…" : "Regenerate link"}
              </button>
            </div>
          )}
        </section>
        <ProblemStatement text={interview.problemStatement} description={interview.description}
          edit={scheduled ? {
            id, editing, setEditing,
            saved: problemStatement => setInterview(current =>
              current?.status === "NOT_STARTED" ? { ...current, problemStatement } : current),
          } : undefined} />
      </div>
      <aside className={card}>
        <h2 className="text-lg font-semibold">Session overview</h2>
        <div className="my-5 flex items-center gap-3 rounded-xl bg-slate-50 p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200">
            <Icon name="user" />
          </span>
          <div className="min-w-0">
            <p className="text-xs text-slate-500">Candidate</p>
            <p className="mt-1 font-semibold wrap-anywhere">
              {interview.candidateName || "Not admitted"}
            </p>
          </div>
        </div>
        <dl className="divide-y divide-slate-100 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-3 py-3">
              <dt className="text-slate-500">{label}</dt>
              <dd className="text-right font-medium wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
        {scheduled && (
          <div className="mt-4">
            <button
              className="primary w-full"
              disabled={busy || !ready || editing}
              onClick={() => void transition("start")}
            >
              Start Interview <Icon name="arrow" />
            </button>
            {editing && <p className="mt-3 text-center text-sm text-slate-600">Save or cancel your edits before starting.</p>}
            {!ready && (
              <p className="mt-3 text-center text-xs leading-5 text-slate-500">
                Available once the candidate joins.
              </p>
            )}
          </div>
        )}
      </aside>
      {notes}
      {sharing && share && replacement && (
        <InterviewDialog
          title={message ? "New invitation created" : "Email invitation"}
          busy={busy}
          close={() => {
            setSharing(false);
            setMessage("");
          }}
        >
          {message && (
            <p role="status" className="notice mt-3">
              {message}
            </p>
          )}
          <InvitationPanel interview={replacement} busy={busy} setBusy={setBusy} />
          <button
            className="text-link mt-5 w-full py-2"
            disabled={busy}
            onClick={() => {
              setSharing(false);
              setMessage("");
            }}
          >
            Done
          </button>
        </InterviewDialog>
      )}
    </div>
  );
}
