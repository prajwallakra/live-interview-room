"use client";

import dynamic from "next/dynamic";
import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { Icon } from "@/shared/components/icon";
import { formatCountdown } from "@/features/interview-timer/utils/countdown";
import { timeline, position, playbackLimit, type Recording } from "../utils/playback";

const Editor = dynamic(() => import("./replay-editor"), {
  ssr: false,
  loading: ({ error, retry }) => <div role="status" className="min-h-80 p-6">
    {error ? <button onClick={retry}>Editor unavailable. Retry</button> : "Loading editor…"}
  </div>,
});

const control = "grid size-10 place-items-center rounded-full text-sm font-semibold hover:bg-white/10";
const time = (ms: number) => formatCountdown(Math.floor(ms / 1000) * 1000);

export type ReplayControls = { seekPaused: (ms: number) => void };

export function ReplayPlayer({ data, ref }: { data: Recording; ref: Ref<ReplayControls> }) {
  const [ms, setMs] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [anchor, setAnchor] = useState<{ at: number; from: number } | null>(null);
  const last = data.events.at(-1);
  const limit = playbackLimit(data);
  const at = useMemo(() => timeline(data), [data]);
  const frame = at(ms);
  const actor = data.events[frame.index - 1]?.actor;

  useEffect(() => {
    if (!anchor) return;
    function pause() { if (document.hidden) setAnchor(null); }
    document.addEventListener("visibilitychange", pause);
    const timer = setInterval(() => {
      const next = position(anchor.from, performance.now() - anchor.at, speed, limit);
      setMs(next);
      if (next >= limit) setAnchor(null);
    }, 40);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [anchor, limit, speed]);

  function seek(target: number, play = !!anchor) {
    const from = position(target, 0, 1, limit);
    setMs(from);
    setAnchor(play && from < limit ? { from, at: performance.now() } : null);
  }

  useImperativeHandle(ref, () => ({ seekPaused: target => seek(target, false) }));

  return (
    <section aria-label="Session replay" className="min-w-0 overflow-hidden rounded-2xl bg-slate-950 text-slate-100 shadow-lg">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-900 px-5 py-4">
        <strong className="flex items-center gap-2 text-sm"><Icon name="code" />{frame.language}</strong>
        <span className="flex items-center gap-2 text-xs text-slate-300"><Icon name="lock" />Read only</span>
      </header>
      <Editor code={frame.code} language={frame.language} />
      <div className="space-y-3 border-t border-white/10 bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <span>{actor ? (actor === "candidate" ? "Candidate" : "Interviewer") + " · Change " + frame.index
            : last ? "Starting code" : "No changes recorded"}</span>
          <span className="font-mono text-sm"><span className="text-white">{time(ms)}</span> / {time(data.durationMs)}</span>
        </div>
        <input type="range" min={0} max={limit} step={1} value={Math.floor(ms)} disabled={!limit}
          aria-label="Replay position" aria-valuetext={time(ms)} onChange={e => seek(e.target.valueAsNumber)}
          className="block h-5 w-full cursor-pointer accent-indigo-400" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button className={control} aria-label="Restart" title="Restart" onClick={() => seek(0)}><Icon name="refresh" /></button>
            <button className={control} aria-label="Back 10 seconds" onClick={() => seek(ms - 10000)}>−10</button>
            <button disabled={!limit} onClick={() => seek(ms >= limit ? 0 : ms, !anchor)}
              className="flex min-w-24 items-center justify-center gap-2 rounded-full bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500">
              <svg width="13" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d={anchor ? "M2 1H6V15H2ZM10 1H14V15H10Z" : "M2 1L15 8 2 15Z"} fill="currentColor" />
              </svg>{anchor ? "Pause" : "Play"}
            </button>
            <button className={control} aria-label="Forward 10 seconds" onClick={() => seek(ms + 10000)}>+10</button>
          </div>
          <div role="group" aria-label="Playback speed" className="flex rounded-xl bg-slate-800 p-1">
            {[1, 2, 4].map(rate => <button key={rate} aria-pressed={speed === rate}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-300 aria-pressed:bg-white aria-pressed:text-slate-900"
              onClick={() => { seek(ms); setSpeed(rate); }}>{rate}x</button>)}
          </div>
        </div>
        {data.status === "partial" && <p className="text-sm text-amber-200">
          Partial recording · Playback stops at {time(limit)}. Later changes are unavailable.
        </p>}
      </div>
    </section>
  );
}
