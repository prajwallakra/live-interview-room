"use client";

import { Icon } from "@/shared/components/icon";
import { useInterviewTimer } from "../hooks/use-interview-timer";
import type { TimerSample } from "../types/timer.types";
import { countdownState, formatCountdown } from "../utils/countdown";

const labels = {
  running: "Time remaining",
  five: "5 minutes or less",
  minute: "Final minute",
  expired: "Time expired",
  finalizing: "Finalizing interview",
  unavailable: "Timer unavailable",
  checking: "Checking time",
};

export function InterviewCountdown({ sample }: { sample?: TimerSample }) {
  const { phase, remainingMs } = useInterviewTimer(sample);
  const state = countdownState(phase, remainingMs);
  const colors =
    state === "minute" || state === "expired"
      ? "border-rose-300 bg-rose-50 text-rose-900"
      : state === "five"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-slate-200 bg-white text-slate-900";

  return (
    <div className={`flex items-center gap-3 rounded-xl border px-4 py-2 shadow-sm ${colors}`}>
      <Icon name="clock" />
      <div>
        {/* Only phase and warning changes belong in the live region. */}
        <span role="status" aria-atomic="true" className="block text-xs font-semibold">
          {labels[state]}
        </span>
        <span
          role="timer"
          aria-label="Interview time remaining"
          aria-live="off"
          className="block text-2xl font-bold tracking-tight tabular-nums"
        >
          {state === "expired"
            ? "00:00"
            : phase === "running" && remainingMs !== null
              ? formatCountdown(remainingMs)
              : "--:--"}
        </span>
      </div>
    </div>
  );
}
