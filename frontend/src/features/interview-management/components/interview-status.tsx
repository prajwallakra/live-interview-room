import { Icon } from "@/shared/components/icon";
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
export function ReplayLink({ id, compact = false }: { id: string; compact?: boolean }) {
  return (
    <Link href={`/interviews/${id}/replay`} prefetch={false}
      title="View replay" aria-label="View replay"
      className={`inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-50 text-sm font-semibold text-indigo-700 hover:bg-indigo-100 ${compact ? "size-10" : "px-4 py-2.5"}`}>
      <Icon name="play" />
      {!compact && "View replay"}
    </Link>
  );
}
export const invitations = {
  pending: "Invitation pending",
  consumed: "Candidate admitted",
  expired: "Invitation expired",
  revoked: "Invitation revoked",
};
