import { useState } from "react";
import { DateRange } from "./date-filter";
import { InterviewDialog } from "./interview-dialog";
import { interviewApi, InterviewApiError } from "../services/interview.api";
import { forgetInvitation } from "../services/owner-invitation";
import Link from "next/link";
import { Icon } from "@/shared/components/icon";
import { noDates, useInterviews } from "../hooks/use-interviews";
import type { Interview } from "../types/interview.types";

import { InterviewStatus, ReplayLink, invitations } from "./interview-status";

const labels = { all: "All", notStarted: "Not Started", live: "Live", ended: "Ended" };

function InterviewCard({ item, onDelete }: { item: Interview; onDelete: () => void }) {
  const action = item.status === "ENDED" || item.status === "CANCELLED" ? "View details" : "Open Interview";
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_4px_#14204005] transition hover:border-blue-200 sm:p-6">
      <span className="hidden size-12 place-items-center rounded-xl bg-indigo-50 text-indigo-600 md:grid">
        <Icon name="code" />
      </span>
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="wrap-anywhere text-lg font-semibold tracking-tight">{item.title}</h2>
          <InterviewStatus status={item.status} />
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
          <span className="flex min-w-0 items-center gap-2 wrap-anywhere">
            <Icon name="code" />
            {item.programmingLanguage}
          </span>
          {item.scheduledAt && (
            <span className="flex items-center gap-2 font-medium text-blue-700">
              <Icon name="calendar" /> Scheduled{" "}
              {new Date(item.scheduledAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
          )}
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
      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
        {item.status === "ENDED" && <ReplayLink id={item.id} compact />}
        <Link
          aria-label={action} title={action}
          className="grid size-10 place-items-center rounded-xl border border-slate-200 text-blue-700 hover:bg-blue-50"
          href={`/interviews/${item.id}`}
        >
          <Icon name="arrow" />
        </Link>
        {item.status !== "LIVE" && (
          <button
            type="button"
            aria-label={"Delete " + item.title}
            title="Delete interview"
            onClick={onDelete}
            className="grid size-10 place-items-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700"
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
    </li>
  );
}

export function InterviewList({ create }: { create: () => void }) {
  const { data, loading, error, status, load, page, dates } = useInterviews();
  const [target, setTarget] = useState<Interview>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const filtered = !!(dates.from || dates.to);
  async function remove() {
    if (!target || busy) return;
    setBusy(true);
    setFailure("");
    try {
      await interviewApi.remove(target.id);
      forgetInvitation(target.id);
      setTarget(undefined);
      setNotice("Interview removed from your dashboard.");
      load(status, data?.pagination.page ?? page);
    } catch (error) {
      setFailure(
        error instanceof InterviewApiError
          ? error.message
          : "Could not delete this interview. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  const total = data?.pagination.total ?? 0;
  return (
    <>
      <div
        className="mb-6 mt-9 flex gap-4 overflow-x-auto border-b border-slate-200 sm:gap-8"
        aria-label="Filter interviews"
        role="group"
      >
        {(["all", "notStarted", "live", "ended"] as const).map((key) => (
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
      <DateRange key={JSON.stringify(dates)} value={dates} apply={(range) => load(status, 1, range)} />
      {notice && (
        <p
          className="mb-4 flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          role="status"
        >
          {notice}
          <button aria-label="Dismiss" onClick={() => setNotice("")}>
            <Icon name="close" />
          </button>
        </p>
      )}
      {target && (
        <InterviewDialog title="Delete interview?" busy={busy} close={() => setTarget(undefined)}>
          <p className="mt-4 leading-7 text-slate-600 wrap-anywhere">
            Remove <strong>{target.title}</strong> from your dashboard?{" "}
            {target.status === "NOT_STARTED"
              ? "This cancels the interview, revokes the link and disconnects anyone waiting."
              : "Saved session data will be retained."}
          </p>
          {failure && (
            <p className="error mt-3" role="alert">
              {failure}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-4">
            <button
              className="text-sm font-semibold"
              disabled={busy}
              onClick={() => setTarget(undefined)}
            >
              Keep interview
            </button>
            <button
              className="rounded-xl bg-rose-700 px-5 py-3 text-sm font-semibold text-white hover:bg-rose-800"
              disabled={busy}
              onClick={remove}
            >
              {busy ? "Deleting…" : "Delete interview"}
            </button>
          </div>
        </InterviewDialog>
      )}
      {loading ? (
        <div role="status" className="grid min-w-0 gap-4">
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
            {!filtered && status === "all" ? "No interviews yet" : "No interviews in this view"}
          </h2>
          <p className="mt-2 text-sm text-slate-500">
            {!filtered && status === "all"
              ? "Create your first interview to get a private candidate link."
              : "Try another status or clear your dates."}
          </p>
          <button
            className="text-link mt-5"
            onClick={!filtered && status === "all" ? create : () => load("all", 1, noDates)}
          >
            {!filtered && status === "all" ? "Create Interview" : "Show all interviews"}
          </button>
        </section>
      ) : (
        <>
          <ul className="grid min-w-0 gap-4">
            {data.items.map((item) => (
              <InterviewCard
                key={item.id}
                item={item}
                onDelete={() => {
                  setFailure("");
                  setNotice("");
                  setTarget(item);
                }}
              />
            ))}
          </ul>
          <nav
            aria-label="Interview pages"
            className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600"
          >
            <span>
              Showing {(data.pagination.page - 1) * data.pagination.limit + 1}–
              {(data.pagination.page - 1) * data.pagination.limit + data.items.length} of {total}
            </span>
            <div className="flex items-center gap-4">
              <button
                className="text-link"
                disabled={data.pagination.page === 1}
                onClick={() => load(status, data.pagination.page - 1)}
              >
                Previous
              </button>
              <span>
                {data.pagination.page} / {data.pagination.totalPages}
              </span>
              <button
                className="text-link"
                disabled={data.pagination.page * data.pagination.limit >= total}
                onClick={() => load(status, data.pagination.page + 1)}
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
