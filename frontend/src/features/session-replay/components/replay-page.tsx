"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/features/authentication/hooks/use-auth";
import { ProblemStatement } from "@/features/interview-management/components/problem-statement";
import { request, InterviewApiError } from "@/features/interview-management/services/interview.api";
import { PrivateNotesPanel } from "@/features/private-notes/components/private-notes-panel";
import { Brand } from "@/shared/components/brand";
import { Icon } from "@/shared/components/icon";
import { notePosition, playbackLimit, type Replay } from "../utils/playback";
import { ReplayPlayer, type ReplayControls } from "./replay-player";

function RecordingView({ id }: { id: string }) {
  const player = useRef<ReplayControls>(null);
  const [duration, setDuration] = useState<number | null>();
  const [data, setData] = useState<Replay>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    // The replay may end early. Notes use the original countdown duration.
    request<{ durationMinutes: number }>(`/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(info => { if (!controller.signal.aborted) setDuration(info.durationMinutes * 60_000); })
      .catch(() => { if (!controller.signal.aborted) setDuration(null); });
    request<Replay>(`/${encodeURIComponent(id)}/replay`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setData(data); })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(err instanceof InterviewApiError
          ? err.status === 410 ? "This recording has expired." : err.message
          : "Could not reach the replay service.");
      });
    return () => controller.abort();
  }, [id, attempt]);

  if (error) return <div role="alert" className="rounded-2xl border border-rose-200 bg-white p-8 text-rose-800">
    {error} <button className="text-link" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</button>
  </div>;
  if (!data) return <p className="rounded-2xl bg-white p-8" role="status">Loading replay…</p>;
  return <>
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-widest text-indigo-700">Session replay</span>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${data.status === "complete"
            ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>{data.status}</span>
        </div>
        <h1 className="wrap-anywhere">{data.title}</h1>
      </div>
      {data.startedAt && <time dateTime={data.startedAt} className="flex items-center gap-2 text-sm text-slate-600">
        <Icon name="calendar" />{new Date(data.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
      </time>}
    </div>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,29%)]">
      {data.status === "unavailable" ? <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
        <h2 className="font-semibold">Replay unavailable</h2>
        <p className="mt-2 text-sm text-slate-600">No recording exists for this interview.</p>
      </div> : <ReplayPlayer ref={player} data={data} />}
      <aside className="grid min-w-0 gap-5">
        <PrivateNotesPanel interviewId={id} ended onTimestamp={remaining => {
          if (data.status === "unavailable" || !player.current) return "Replay unavailable.";
          if (duration === undefined) return "Loading interview duration. Try again in a moment.";
          if (duration === null) return "Could not load interview duration. Reload to retry.";
          const target = notePosition(duration, remaining, playbackLimit(data));
          if (target === null) return "This note falls outside the available recording.";
          player.current.seekPaused(target);
        }} />
        <ProblemStatement text={data.problemStatement} />
      </aside>
    </div>
  </>;
}

export function ReplayPage({ id }: { id: string }) {
  const { profile, failed } = useAuth();
  return <main className="min-h-dvh bg-slate-50">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <Brand />
        <Link href={`/interviews/${encodeURIComponent(id)}`} className="text-link flex items-center gap-2">
          <Icon name="back" />Interview details
        </Link>
      </div>
    </header>
    <div className="mx-auto max-w-[1920px] px-4 py-5 sm:px-8">
      {failed ? <p role="alert">Could not verify your account. Please reload.</p> :
        profile ? <RecordingView key={profile.id + id} id={id} /> : <p role="status">Checking your session…</p>}
    </div>
  </main>;
}
