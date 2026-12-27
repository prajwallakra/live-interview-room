import type { Interview } from "../types/interview.types";
const statuses = {
  NOT_STARTED: ["Not Started", "bg-blue-50 text-blue-700"],
  LIVE: ["Live", "bg-emerald-50 text-emerald-800"],
  ENDED: ["Ended", "bg-slate-100 text-slate-600"],
  CANCELLED: ["Cancelled", "bg-rose-50 text-rose-700"],
};
export function InterviewStatus({ status }: { status: Interview["status"] }) {
  const [label, color] = statuses[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${color}`}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
export function ReplayPlaceholder() {
  return (
    <button
      disabled
      className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600"
    >
      Replay unavailable
    </button>
  );
}
export const invitations = {
  pending: "Invitation pending",
  consumed: "Candidate admitted",
  expired: "Invitation expired",
  revoked: "Invitation revoked",
};
