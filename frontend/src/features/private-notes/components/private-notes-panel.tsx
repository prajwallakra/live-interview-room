"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { InterviewDialog } from "@/features/interview-management/components/interview-dialog";
import { formatCountdown } from "@/features/interview-timer/utils/countdown";
import { Icon } from "@/shared/components/icon";
import { usePrivateNotes } from "../hooks/use-private-notes";
import { useTimeline } from "../hooks/use-timeline";
import type { TimelineSession } from "../services/note-session";
import type { TimelineEntry } from "../types/private-note.types";
import { MAX_NOTE_LENGTH } from "../utils/notes";

const primary = "inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
const link = "text-sm font-semibold text-blue-700 hover:underline disabled:opacity-50";
const actionIcon = "grid size-9 place-items-center rounded-lg disabled:opacity-50";
const danger = actionIcon + " text-rose-700 hover:bg-rose-50";

function timestamp(entry: TimelineEntry) {
  if (entry.phase === "ended") return "After interview";
  if (entry.phase === "legacy" || entry.remainingMs === null) return "Timestamp unavailable";
  return formatCountdown(entry.remainingMs) + " remaining";
}

function NoteField({ value, change, disabled, editing, blur }: {
  value: string;
  change: (value: string) => void;
  disabled: boolean;
  editing?: boolean;
  blur?: () => void;
}) {
  const countId = useId();
  return (
    <>
      <textarea
        aria-label={editing ? "Edit note" : "New note"}
        aria-describedby={`notes-privacy ${countId}`}
        className="mt-3 block min-h-24 w-full resize-y rounded-xl border border-slate-300 px-3 py-2 text-base leading-6 text-slate-900 placeholder:text-slate-500 focus:outline-2 focus:outline-blue-600"
        rows={3} placeholder="Write an observation…" autoComplete="off" spellCheck={false}
        maxLength={MAX_NOTE_LENGTH} value={value} readOnly={disabled}
        onChange={event => change(event.target.value)}
        onBlur={event => { if (!event.relatedTarget?.closest("[aria-labelledby=private-notes-heading]")) blur?.(); }}
      />
      <span id={countId} className="mt-1 block text-right text-xs tabular-nums text-slate-500">
        {value.length.toLocaleString("en-US")} / 10,000 characters
      </span>
    </>
  );
}

type Selection = { entry: TimelineEntry; version: string; deleting: boolean };

function EntryEditor({ queue, ended, selection, close }: {
  queue: TimelineSession;
  ended: boolean;
  selection: Selection;
  close: (id: string) => void;
}) {
  const notes = usePrivateNotes(queue, ended, selection.entry, selection.version);
  const [confirming, setConfirming] = useState(selection.deleting);
  const { action, remote, deleting, dirty, saved } = notes;
  const busy = deleting || action === "saving" || action === "checking";
  const removed = action === "idle" && saved === null;
  useEffect(() => {
    if (removed || action === "unavailable") close(selection.entry.id);
  }, [removed, action, close, selection.entry.id]);

  function finish(confirmed: boolean) {
    setConfirming(false);
    notes.finishDelete(confirmed);
    if (!confirmed && selection.deleting) close(selection.entry.id);
  }

  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <strong>Editing note</strong>
        <span role="status" className="text-slate-600">
          {action === "failed" ? "Save failed" : action === "conflict" ? "Conflict" :
            deleting ? "Deleting…" : busy ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}
        </span>
      </div>
      {action === "limit" && (
        <p role="alert" className="mt-2 text-sm text-rose-800">Timeline limit reached. Shorten this draft or free space and retry.{" "}
          <button className={link} onClick={notes.retry}>Retry</button>
        </p>
      )}
      {action === "failed" && (
        <p role="alert" className="mt-2 text-sm text-rose-800">
          Could not confirm the change. <button className={link} onClick={notes.retry}>Retry</button>
        </p>
      )}
      {action === "conflict" && (
        <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <p role="alert">The timeline changed. Your draft is preserved below.</p>
          {notes.compareFailed && <p>Could not load the latest version.</p>}
          {remote !== undefined && (
            <>
              <p className="my-2 max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">
                {remote ? remote.content || "Saved note is empty." : "This note was deleted in another tab."}
              </p>
              <div className="flex flex-wrap gap-3">
                {remote && <button className={link} onClick={() => notes.resolve(true)}>Keep my draft</button>}
                <button className={link} onClick={() => {
                  if (window.confirm("Discard your local draft?")) notes.resolve(false);
                }}>{remote ? "Load saved notes" : "Discard draft"}</button>
              </div>
            </>
          )}
          <button className={link} onClick={notes.compare}>
            {remote === undefined ? "Compare saved notes" : "Refresh comparison"}
          </button>
        </div>
      )}
      <NoteField editing value={notes.draft} change={notes.edit} disabled={deleting} blur={notes.flush} />
      <div className="mt-2 flex items-center justify-between gap-2">
        <button className={danger} disabled={deleting || action === "conflict" || action === "checking"}
          aria-label="Delete note" title="Delete note" data-delete-notes onClick={() => { notes.pauseForDelete(); setConfirming(true); }}><Icon name="trash" /></button>
        <button className={primary} disabled={busy || dirty || action !== "idle"} onClick={() => close(selection.entry.id)}>Done</button>
      </div>
      {confirming && (
        <InterviewDialog title="Delete private note?" busy={false} close={() => finish(false)}>
          <p className="my-5 text-slate-600">Delete this entry and discard its unsaved edits?</p>
          <div className="flex justify-end gap-5 text-sm font-semibold">
            <button onClick={() => finish(false)}>Cancel</button>
            <button className="rounded-xl bg-rose-700 px-4 py-2.5 text-white" onClick={() => finish(true)}>
              Delete permanently
            </button>
          </div>
        </InterviewDialog>
      )}
    </div>
  );
}

export function PrivateNotesPanel({ interviewId, ended, onTimestamp }: {
  interviewId: string;
  ended: boolean;
  onTimestamp?: (remainingMs: number) => string | undefined;
}) {
  const [feedback, setFeedback] = useState<{ id: string; message: string }>();
  const badge = "inline-block rounded-md bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-800 tabular-nums";

  function noteTime(entry: TimelineEntry) {
    const remaining = entry.remainingMs;
    if (!onTimestamp || entry.phase === "legacy" || (entry.phase === "live" && remaining === null))
      return <span className={badge}>{timestamp(entry)}</span>;
    const after = entry.phase === "ended";
    return (
      <button type="button" className={badge + " text-left hover:bg-indigo-100 hover:underline"}
        title={after ? "About this timestamp" : "Pause and jump to this note"}
        onClick={() => {
          const message = after || remaining === null
            ? "This note was added after the interview ended."
            : onTimestamp(remaining);
          setFeedback(message ? { id: entry.id, message } : undefined);
        }}>
        {timestamp(entry)}
      </button>
    );
  }

  const notes = useTimeline(interviewId, ended);
  const { loaded, status, draft } = notes;
  const timeline = loaded?.timeline;
  const [editors, setEditors] = useState<Record<string, Selection>>({});
  const close = useCallback((id: string) => {
    setEditors(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);
  const list = useRef<HTMLOListElement>(null);
  const count = timeline?.entries.length ?? 0;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [count]);
  if (status === "unavailable") return null;
  const busy = status === "loading" || status === "saving" || status === "waiting";
  // A remote deletion must not unmount the editor containing a local draft.
  const rows = [...(timeline?.entries ?? [])];
  for (const { entry } of Object.values(editors)) {
    if (!rows.some(row => row.id === entry.id)) rows.push(entry);
  }
  function choose(entry: TimelineEntry, deleting: boolean) {
    const version = timeline?.version;
    if (version) setEditors(current => ({ ...current, [entry.id]: { entry, version, deleting } }));
  }

  return (
    <section aria-labelledby="private-notes-heading"
      className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
          <Icon name="lock" />
        </span>
        <div>
          <h2 id="private-notes-heading" className="font-semibold">Private notes</h2>
          <p id="notes-privacy" className="text-xs text-slate-600">Only you can see these notes.</p>
        </div>
        {timeline && <span className="ml-auto rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold">{count}</span>}
      </div>
      {status === "loading" && <p role="status" className="mt-4 text-sm">Loading notes…</p>}
      {loaded && (rows.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-600">No notes yet</p>
      ) : (
        <ol ref={list} aria-label="Notes timeline" className="mt-4 max-h-[28rem] overflow-y-auto overscroll-contain pr-1 pl-2">
          {rows.map(entry => (
            <li key={entry.id} className="relative border-l border-slate-200 pb-4 pl-4 last:pb-1">
              <span className="absolute top-2 -left-1 size-2 rounded-full bg-indigo-600 ring-4 ring-white" />
              <div className={onTimestamp && !editors[entry.id] ? "grid grid-cols-[minmax(0,1fr)_auto] gap-2" : undefined}>
                <div className="min-w-0">
                  {noteTime(entry)}
                  {feedback?.id === entry.id && (
                    <p role="status" className="mt-1 text-xs leading-5 text-slate-600">{feedback.message}</p>
                  )}
                  {editors[entry.id] ? (
                    <EntryEditor queue={loaded.session} ended={ended} selection={editors[entry.id]!} close={close} />
                  ) : (
                    <p className="my-2 text-sm leading-6 whitespace-pre-wrap wrap-anywhere text-slate-800">{entry.content || "Empty note"}</p>
                  )}
                </div>
                {!editors[entry.id] && (
                  <div className={onTimestamp ? "flex flex-col items-center gap-1" : "flex gap-4"}>
                    <button className={actionIcon + " text-blue-700 hover:bg-blue-50"} aria-label="Edit" title="Edit note" onClick={() => choose(entry, false)}><Icon name="pencil" /></button>
                    <button className={danger} aria-label="Delete" title="Delete note" onClick={() => choose(entry, true)}><Icon name="trash" /></button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      ))}
      {(status === "failed" || status === "loadFailed") && (
        <p role="alert" className="mt-3 text-sm text-rose-800">
          {status === "failed" ? "Could not confirm the save. Retry with the same request." : "Could not load notes."}{" "}
          <button className={link} onClick={status === "failed" ? notes.add : notes.refresh}>Retry</button>
        </p>
      )}
      {status === "conflict" && (
        <p role="alert" className="mt-3 text-sm text-amber-900">
          Conflict. Refresh the timeline to review changes. Your draft will stay here.{" "}
          <button className={link} onClick={notes.refresh}>Refresh timeline</button>
        </p>
      )}
      {status === "limit" && <p role="alert" className="mt-3 text-sm text-rose-800">Timeline limit reached. Shorten your note or remove an entry.</p>}
      {status === "waiting" && <p role="status" className="mt-3 text-sm text-amber-900">
        Interview time unavailable. Retry in {notes.delay} {notes.delay === 1 ? "second" : "seconds"}.
      </p>}
      {timeline && (
        <form onSubmit={event => { event.preventDefault(); void notes.add(); }}>
          <NoteField value={draft} change={notes.setDraft} disabled={status === "saving" || status === "failed" || status === "waiting"} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {draft && <button type="button" className={link} disabled={busy || status === "loadFailed"} onClick={notes.discard}>Discard</button>}
            <button className={primary + " ml-auto"} disabled={!draft.trim() || (status !== "ready" && status !== "limit")}>
              <Icon name="plus" /> {status === "saving" ? "Adding…" : "Add note"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
