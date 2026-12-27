import type { TimerSync } from "../types/timer.types";

export function formatCountdown(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (hours) parts.unshift(hours);
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

export function countdownState(phase: TimerSync["phase"] | undefined, ms: number | null) {
  if (phase === "finalizing") return "finalizing";
  if (phase === "expired") return "expired";
  if (phase === "unavailable") return "unavailable";
  if (phase !== "running" || ms === null || ms <= 0) return "checking";
  if (ms <= 60_000) return "minute";
  if (ms <= 300_000) return "five";
  return "running";
}
