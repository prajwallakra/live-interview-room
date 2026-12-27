export type TimerSync = {
  deadline: number | null;
  serverNow: number | null;
  phase: "running" | "uncertain" | "unavailable" | "expired" | "finalizing";
  readOnly: boolean;
};

export type TimerSample = TimerSync & { receivedAt: number };

export function permitsEditing(timer?: TimerSync) {
  return timer?.phase === "running" && timer.readOnly === false;
}
