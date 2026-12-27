"use client";

import { Room } from "@/features/candidate-joining/components/room";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { interviewApi } from "@/features/interview-management/services/interview.api";

import { InvitationPanel } from "./invitation-panel";
import { InterviewStatus, ReplayPlaceholder, invitations } from "./interview-status";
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState<CreatedInterview>();
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    interviewApi
      .get(id)
      .then((value) => {
        if (active) setInterview(value);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load this interview.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const admitted = useCallback((candidateName: string) => {
    setInterview((current) =>
      current?.status === "NOT_STARTED" && current.invitationStatus !== "consumed"
        ? { ...current, candidateName, invitationStatus: "consumed" }
        : current,
    );
    setReplacement(undefined);
    setMessage("");
  }, []);

  const lifecycle = useCallback((status: "LIVE" | "ENDED", at: string) => {
    setInterview((current) => {
      if (!current || current.status === "ENDED" || current.status === "CANCELLED") return current;
      return status === "LIVE"
        ? { ...current, status, startedAt: at, invitationStatus: "consumed" }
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
        setReplacement(undefined);
        setMessage("Interview cancelled.");
      } else {
        const item = await interviewApi.regenerate(id);
        setInterview(item);
        setReplacement(item);
        setMessage("New invitation created. The old link is no longer valid.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this interview.");
    } finally {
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
  const room = (scheduled || live) && (
    <Room id={interview.id} onAdmission={admitted} onLifecycle={lifecycle}
      controls={live && (
        <button
          className="rounded-xl bg-rose-700 px-5 py-3 text-sm font-semibold text-white hover:bg-rose-800"
          disabled={busy}
          onClick={() => void transition("end")}
        >
          {busy ? "Updating…" : "End Interview"}
        </button>
      )}
    />
  );
  if (live) return (
    <>
      {room}
      {error && <p className="error mt-4" role="alert">{error}</p>}
    </>
  );
  const share = scheduled && ["pending", "expired"].includes(interview.invitationStatus);
  const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7";
  const facts = [
    ["Duration", interview.durationMinutes + " minutes"],
    ["Language", interview.programmingLanguage],
    ["Candidate", interview.candidateName || "Not admitted"],
    ["Scheduled", dateLabel(interview.scheduledAt)],
    ["Created", dateLabel(interview.createdAt)],
    ...(interview.startedAt ? [["Started", dateLabel(interview.startedAt)]] : []),
    ...(interview.endedAt ? [["Ended", dateLabel(interview.endedAt)]] : []),
  ];
  return (
    <>
      {room}
      <div className="mb-7 flex flex-wrap items-center gap-4">
        <h1 className="wrap-anywhere">{interview.title}</h1>
        <InterviewStatus status={interview.status} />
        {interview.status === "ENDED" && <ReplayPlaceholder />}
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
        <section className={card}>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Icon name="code" />
            Problem statement
          </h2>
          <p className="mt-4 whitespace-pre-wrap wrap-anywhere text-base leading-7 text-slate-700">
            {scheduled ? "The problem statement will appear when the interview starts." : "The live workspace is closed."}
          </p>
          {interview.description && (
            <p className="mt-6 whitespace-pre-wrap wrap-anywhere border-t border-slate-100 pt-4 text-slate-600">
              {interview.description}
            </p>
          )}
        </section>
        <section className={card}>
          <h2 className="text-lg font-semibold">Interview details</h2>
          <dl className="mt-4 grid gap-4 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-5">
                <dt className="text-slate-500">{label}</dt>
                <dd className="text-right font-medium wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
          {scheduled && (
            <>
              <button
                className="primary mt-5 w-full"
                disabled={busy || interview.invitationStatus !== "consumed"}
                onClick={() => void transition("start")}
              >
                Start Interview
              </button>
              {interview.invitationStatus !== "consumed" && (
                <p className="mt-2 text-center text-sm text-slate-500">
                  Available once the candidate joins.
                </p>
              )}
            </>
          )}
        </section>
        <section className={card + " lg:col-span-2"}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Icon name="link" />
              Candidate invitation
            </h2>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-700">
              {invitations[interview.invitationStatus]}
            </span>
          </div>
          {message && (
            <p role="status" className="notice mt-3">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="error mt-3">
              {error}{" "}
              <button className="text-link" onClick={() => window.location.reload()}>
                Refresh
              </button>
            </p>
          )}
          {interview.consumedAt && (
            <p className="mt-3 text-sm text-slate-600">Admitted {dateLabel(interview.consumedAt)}</p>
          )}
          {share &&
            (replacement ? (
              <div className="max-w-xl">
                <InvitationPanel interview={replacement} busy={busy} setBusy={setBusy} />
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                <div className="text-sm leading-6 text-slate-600">
                  {interview.invitationExpiresAt && (
                    <p>
                      {interview.invitationStatus === "pending" ? "Expires" : "Expired"}{" "}
                      {dateLabel(interview.invitationExpiresAt)}
                    </p>
                  )}
                  <p>Need another copy? Replacing the link disables the previous one.</p>
                </div>
                <button
                  disabled={busy}
                  onClick={() => void change("replace")}
                  className="text-link rounded-lg border border-blue-200 px-4 py-3 hover:bg-blue-50"
                >
                  Generate replacement link
                </button>
              </div>
            ))}
        </section>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <Link href="/dashboard" className="text-link">
          Back to interviews
        </Link>
        {scheduled && (
          <button
            disabled={busy}
            onClick={() => void change("cancel")}
            className="rounded-lg border border-rose-200 bg-white px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50"
          >
            Cancel interview
          </button>
        )}
      </div>
    </>
  );
}
