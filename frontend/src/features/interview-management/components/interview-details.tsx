"use client";

import { Room } from "@/features/candidate-joining/components/room";
import Link from "next/link";
import { useEffect, useState } from "react";
import { interviewApi } from "@/features/interview-management/services/interview.api";

import type { Interview } from "../types/interview.types";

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

  async function cancel() {
    if (
      !interview ||
      !window.confirm("Cancel this interview? The candidate invitation will no longer be usable.")
    )
      return;
    try {
      setInterview(await interviewApi.cancel(interview.id));
      setMessage("Interview cancelled.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel this interview.");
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

  return (
    <div className="mt-10 max-w-3xl rounded-2xl border border-slate-200 bg-white p-7">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl">{interview.title}</h1>
          <p className="mt-2 text-slate-500">
            {interview.status} · {interview.programmingLanguage} · {interview.durationMinutes} minutes
          </p>
        </div>
        {interview.status === "scheduled" && (
          <button
            onClick={() => void cancel()}
            className="rounded-lg border border-rose-200 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"
          >
            Cancel interview
          </button>
        )}
      </div>
      {interview.status === "scheduled" && <Room id={interview.id} />}
      {interview.problemStatement && (
        <section className="mt-7">
          <h2 className="font-semibold">Problem statement</h2>
          <p className="mt-2 whitespace-pre-wrap wrap-anywhere text-slate-700">
            {interview.problemStatement}
          </p>
        </section>
      )}
      {interview.description && (
        <p className="mt-7 whitespace-pre-wrap text-slate-700">{interview.description}</p>
      )}
      <dl className="mt-8 grid gap-5 border-t border-slate-100 pt-6 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-slate-500">Scheduled</dt>
          <dd className="mt-1 font-medium">{dateLabel(interview.scheduledAt)}</dd>
        </div>
        <div>
          <dt className="text-sm text-slate-500">Created</dt>
          <dd className="mt-1 font-medium">{dateLabel(interview.createdAt)}</dd>
        </div>
      </dl>
      <Link href="/dashboard" className="text-link mt-7 inline-block">
        Back to interviews
      </Link>
    </div>
  );
}
