import { useId, useRef, useState, type FormEvent } from "react";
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

export function InvitationPanel({
  interview,
  busy,
  setBusy,
}: {
  interview: CreatedInterview;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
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
        Share this private, single-use link with one candidate. You can copy it again from this tab while
        it’s active.
        {interview.invitationExpiresAt && (
          <span className="mt-1 block font-medium">
            Expires {new Date(interview.invitationExpiresAt).toLocaleString()}
          </span>
        )}
      </p>
      <CopyInvitation interview={interview} />
      <form onSubmit={send} className="mt-6 gap-3">
        <label>
          Candidate email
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
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl bg-emerald-50 p-4 text-sm font-medium text-emerald-800 wrap-anywhere"
          >
            <Icon name="check" />
            {sent}
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </form>
    </>
  );
}

export function CopyInvitation({ interview }: { interview: CreatedInterview }) {
  const [copy, setCopy] = useState("");
  const linkId = useId();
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
  return (
    <div className="mt-6 rounded-xl bg-blue-50 p-4">
      <label htmlFor={linkId}>Candidate invitation link</label>
      <div className="mt-2 flex items-center gap-3">
        <input
          id={linkId}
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
  );
}
