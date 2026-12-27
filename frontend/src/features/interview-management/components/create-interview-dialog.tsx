import { InterviewDialog } from "./interview-dialog";
import { languages } from "@/features/live-collaboration/utils/languages";
import { InvitationPanel } from "./invitation-panel";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Icon } from "@/shared/components/icon";
import { interviewApi, InterviewApiError } from "../services/interview.api";
import type { CreatedInterview } from "../types/interview.types";

const field =
  "mt-2 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-3 text-base font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";
function message(error: unknown) {
  return error instanceof InterviewApiError
    ? error.message
    : "Couldn’t reach the server. Please try again.";
}

export function CreateInterviewDialog({ close, created }: { close: () => void; created: () => void }) {
  const [interview, setInterview] = useState<CreatedInterview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) || "").trim();
    if (!value("title") || !value("problemStatement")) {
      setError("Enter a title and problem statement.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const item = await interviewApi.create({
        title: value("title"),
        problemStatement: value("problemStatement"),
        durationMinutes: Number(value("durationMinutes")),
        programmingLanguage: value("programmingLanguage"),
        ...(value("scheduledAt") ? { scheduledAt: new Date(value("scheduledAt")).toISOString() } : {}),
      });
      setInterview(item);
      created();
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <InterviewDialog
      title={interview ? "Interview created" : "Create Interview"}
      busy={busy}
      close={close}
    >
      {interview ? (
        <>
          <InvitationPanel interview={interview} busy={busy} setBusy={setBusy} />
          <div className="mt-6 flex flex-wrap justify-between gap-4 border-t border-slate-200 pt-5 text-sm font-semibold">
            <button disabled={busy} onClick={close}>
              Back to Dashboard
            </button>
            {!busy && (
              <Link
                onNavigate={close}
                className="text-link flex items-center gap-1"
                href={`/interviews/${interview.id}`}
              >
                Open Interview <Icon name="arrow" />
              </Link>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-slate-600">Set up a coding session for one candidate.</p>
          <form onSubmit={submit} className="mt-6 gap-4">
            <label>
              Interview title
              <input
                className={field}
                name="title"
                placeholder="Frontend developer interview"
                maxLength={120}
                required
              />
            </label>
            <label>
              Problem statement
              <textarea
                className={field}
                name="problemStatement"
                placeholder="Describe the task, constraints and expected output…"
                rows={4}
                maxLength={10000}
                required
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label>
                Duration (minutes)
                <input
                  className={field}
                  name="durationMinutes"
                  type="number"
                  defaultValue="45"
                  min="1"
                  max="480"
                  required
                />
              </label>
              <label>
                Programming language
                <select name="programmingLanguage" className={field} defaultValue="JavaScript">
                  {Object.keys(languages).map((language) => (
                    <option key={language}>{language}</option>
                  ))}
                </select>
              </label>
            </div>
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-blue-700">
                Schedule for later
              </summary>
              <label className="mt-4">
                Scheduled start (optional, local time)
                <input name="scheduledAt" type="datetime-local" className={field} />
              </label>
            </details>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="flex items-center justify-end gap-6 border-t border-slate-100 pt-3">
              <button type="button" className="text-sm font-semibold" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button className="primary px-5" disabled={busy}>
                {busy ? "Creating…" : "Create Interview"}
              </button>
            </div>
          </form>
        </>
      )}
    </InterviewDialog>
  );
}
