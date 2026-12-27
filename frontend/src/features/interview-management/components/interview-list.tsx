import Link from "next/link";
import { Icon } from "@/shared/components/icon";
import { useInterviews } from "../hooks/use-interviews";
import type { Interview } from "../types/interview.types";

const labels = {
  all: "All",
  scheduled: "Not Started",
  live: "Live",
  ended: "Ended",
  cancelled: "Cancelled",
};
const colors = {
  scheduled: "bg-blue-50 text-blue-700",
  live: "bg-emerald-50 text-emerald-800",
  ended: "bg-slate-100 text-slate-600",
  cancelled: "bg-red-50 text-red-700",
};
const invitations = {
  pending: "Invitation pending",
  consumed: "Candidate admitted",
  expired: "Invitation expired",
  revoked: "Invitation revoked",
};

function InterviewCard({ item }: { item: Interview }) {
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_4px_#14204005] transition hover:border-blue-200 sm:p-6">
      <span className="hidden size-12 place-items-center rounded-xl bg-indigo-50 text-indigo-600 sm:grid">
        <Icon name="code" />
      </span>
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="wrap-anywhere text-lg font-semibold tracking-tight">{item.title}</h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${colors[item.status]}`}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {labels[item.status]}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-600 [&_svg]:size-4 [&_svg]:shrink-0">
          <span className="flex items-center gap-2 wrap-anywhere">
            <Icon name={item.candidateName ? "user" : "link"} />
            {item.candidateName || invitations[item.invitationStatus]}
          </span>
          <span className="flex items-center gap-2">
            <Icon name="clock" />
            {item.durationMinutes} min
          </span>
          <span className="flex items-center gap-2">
            <Icon name="calendar" />
            Created{" "}
            {new Date(item.createdAt).toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </span>
        </div>
      </div>
      <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:flex-col">
        {item.status === "ended" && <span className="text-xs text-slate-500">Replay unavailable</span>}
        <Link
          className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
          href={`/interviews/${item.id}`}
        >
          {item.status === "live" ? "Enter Room" : item.status === "scheduled" ? "Open" : "View details"}
          <Icon name="arrow" />
        </Link>
      </div>
    </li>
  );
}

export function InterviewList({ create }: { create: () => void }) {
  const { data, loading, error, status, load, page } = useInterviews();
  const total = data?.counts[status] ?? 0;
  return (
    <>
      <div
        className="mb-6 mt-9 flex gap-4 overflow-x-auto border-b border-slate-200 sm:gap-8"
        aria-label="Filter interviews"
        role="group"
      >
        {(["all", "scheduled", "live", "ended"] as const).map((key) => (
          <button
            key={key}
            aria-pressed={status === key}
            onClick={() => load(key)}
            className="flex shrink-0 items-center gap-2 border-b-2 border-transparent py-3 text-sm font-semibold text-slate-500 hover:text-blue-700 focus-visible:outline-offset-[-3px] aria-pressed:border-blue-600 aria-pressed:text-blue-700"
          >
            {labels[key]}
            {data && (
              <span className="hidden rounded-md bg-slate-200/60 px-2 py-0.5 text-xs sm:block">
                {data.counts[key]}
              </span>
            )}
          </button>
        ))}
      </div>
      {loading ? (
        <div role="status" className="grid gap-4">
          <span className="sr-only">Loading interviews</span>
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/70" />
          ))}
        </div>
      ) : error || !data ? (
        <p className="rounded-xl bg-white p-8 text-center" role="alert">
          Couldn’t load interviews.{" "}
          <button className="text-link" onClick={() => load(status, page)}>
            Retry
          </button>
        </p>
      ) : !data.items.length ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-16 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-blue-50 text-blue-700 [&_svg]:size-7">
            <Icon name="calendar" />
          </span>
          <h2 className="mt-5 text-xl font-semibold">
            {status === "all" ? "No interviews yet" : "No interviews in this view"}
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            {status === "all"
              ? "Create your first interview to get a private candidate link."
              : "Try a different status to find your interviews."}
          </p>
          <button className="text-link mt-5" onClick={status === "all" ? create : () => load("all")}>
            {status === "all" ? "Create Interview" : "Show all interviews"}
          </button>
        </section>
      ) : (
        <>
          <ul className="grid gap-4">
            {data.items.map((item) => (
              <InterviewCard key={item.id} item={item} />
            ))}
          </ul>
          <nav
            aria-label="Interview pages"
            className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600"
          >
            <span>
              Showing {(data.page - 1) * data.pageSize + 1}–
              {(data.page - 1) * data.pageSize + data.items.length} of {total}
            </span>
            <div className="flex items-center gap-4">
              <button
                className="text-link"
                disabled={data.page === 1}
                onClick={() => load(status, data.page - 1)}
              >
                Previous
              </button>
              <span>
                {data.page} / {Math.ceil(total / data.pageSize)}
              </span>
              <button
                className="text-link"
                disabled={data.page * data.pageSize >= total}
                onClick={() => load(status, data.page + 1)}
              >
                Next
              </button>
            </div>
          </nav>
        </>
      )}
    </>
  );
}
