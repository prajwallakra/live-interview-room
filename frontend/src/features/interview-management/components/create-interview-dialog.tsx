import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
  const dialog = useRef<HTMLDialogElement>(null);
  const [interview, setInterview] = useState<CreatedInterview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) || "").trim();
    if (!value("title") || !value("problemStatement") || !value("programmingLanguage")) {
      setError("Enter a title, problem statement and programming language.");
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
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="m-auto max-h-[94dvh] w-[min(34rem,94vw)] rounded-2xl p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs sm:p-8"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="dialog-title" className="text-2xl font-bold tracking-tight">
          {interview ? "Interview created" : "Create Interview"}
        </h2>
        <button
          aria-label="Close"
          disabled={busy}
          onClick={close}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
        >
          <Icon name="close" />
        </button>
      </div>
      {interview ? (
        <Invitation interview={interview} close={close} busy={busy} setBusy={setBusy} />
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
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-blue-700">
                Language and scheduling
              </summary>
              <label className="mt-4">
                Language
                <input
                  name="programmingLanguage"
                  defaultValue="JavaScript"
                  maxLength={40}
                  className={field}
                />
              </label>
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
    </dialog>
  );
}

function Invitation({
  interview,
  close,
  busy,
  setBusy,
}: {
  interview: CreatedInterview;
  close: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const [copy, setCopy] = useState("");
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const link = useRef<HTMLInputElement>(null);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(interview.invitationLink);
      setCopy("Link copied.");
    } catch {
      link.current?.select();
      setCopy("Link selected. Copy it manually.");
    }
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = String(new FormData(event.currentTarget).get("email")).trim();
    setError("");
    setSent("");
    setBusy(true);
    try {
      const token = new URL(interview.invitationLink).pathname.split("/").pop()!;
      await interviewApi.invite(interview.id, email, token);
      setSent("Invitation queued for " + email + ".");
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        This link admits one candidate. Copy or email it before closing this window. It won’t be shown
        again.
      </p>
      <div className="mt-6 rounded-xl bg-blue-50 p-4">
        <label htmlFor="invite">Candidate invitation link</label>
        <div className="mt-2 flex items-center gap-3">
          <input
            id="invite"
            ref={link}
            readOnly
            value={interview.invitationLink}
            onFocus={(event) => event.target.select()}
            className="min-w-0 flex-1 rounded-lg border border-blue-100 bg-white p-3 text-sm"
          />
          <button onClick={copyLink} className="text-link flex items-center gap-1">
            <Icon name="copy" />
            Copy
          </button>
        </div>
        <p className="notice" role="status">
          {copy}
        </p>
      </div>
      <form onSubmit={send} className="mt-6 gap-3">
        <label>
          Candidate email (optional)
          <input
            required
            type="email"
            name="email"
            placeholder="candidate@example.com"
            maxLength={254}
            className={field}
            readOnly={busy}
          />
        </label>
        <button className="primary" disabled={busy}>
          <Icon name="email" />
          {busy ? "Sending…" : "Send Invitation"}
        </button>
        {sent && (
          <p role="status" className="notice wrap-anywhere">
            {sent}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-4 border-t border-slate-200 pt-5 text-sm font-semibold">
        <button onClick={close} disabled={busy}>
          Back to Dashboard
        </button>
        {!busy && (
          <Link className="text-link flex items-center gap-1" href={`/interviews/${interview.id}`}>
            Open Interview <Icon name="arrow" />
          </Link>
        )}
      </div>
    </>
  );
}
