import { useEffect, useState } from "react";
import type { TimerSample } from "../types/timer.types";

// Display estimate only. Even zero cannot change the server's phase or permissions.
export function remainingMs(sample: TimerSample | undefined, now: number) {
  if (sample?.deadline == null || sample.serverNow == null) return null;
  const elapsed = Math.max(0, now - sample.receivedAt);
  return Math.max(0, sample.deadline - sample.serverNow - elapsed);
}

// Subscribe in the countdown leaf only. No ticking is needed by the workspace or editor.
export function useInterviewTimer(sample?: TimerSample) {
  const [now, setNow] = useState(0);
  const phase = sample?.phase;
  useEffect(() => {
    if (phase !== "running") return;
    const interval = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(interval);
  }, [phase]);
  return { phase, remainingMs: remainingMs(sample, now) };
}
