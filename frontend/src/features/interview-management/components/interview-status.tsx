import Link from "next/link";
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
export function ReplayLink({ id }: { id: string }) {
  return (
    <Link href={`/interviews/${id}/replay`} prefetch={false}
      className="inline-flex items-center gap-2 rounded-xl bg-indigo-50 px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-100">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 1L15 8 3 15Z" fill="currentColor" />
      </svg>
      View replay
    </Link>
  );
}
export const invitations = {
  pending: "Invitation pending",
  consumed: "Candidate admitted",
  expired: "Invitation expired",
  revoked: "Invitation revoked",
};
