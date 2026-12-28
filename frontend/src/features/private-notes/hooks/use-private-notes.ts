import { useEffect, useRef, useState } from "react";
import { getAccessToken } from "@/features/authentication/services/auth-storage";
import { createNoteSession, initialNotes, type TimelineSession } from "../services/note-session";
import { MAX_NOTE_LENGTH } from "../utils/notes";

import type { TimelineEntry } from "../types/private-note.types";

export function usePrivateNotes(queue: TimelineSession, ended: boolean, entry: TimelineEntry, version: string) {
  const initial = useRef({ ...entry, version });
  const noteId = entry.id;
  const [state, setState] = useState(initialNotes);
  const session = useRef<ReturnType<typeof createNoteSession> | null>(null);
  const dirty = state.draft !== (state.saved?.content ?? "");

  useEffect(() => {
    const current = createNoteSession(queue.editor(noteId), setState);
    session.current = current;
    void current.load(initial.current);
    window.addEventListener("online", current.retry);
    window.addEventListener("pagehide", current.flush);
    return () => {
      window.removeEventListener("online", current.retry);
      window.removeEventListener("pagehide", current.flush);
      session.current = null;
      current.close();
    };
  }, [noteId, queue]);

  useEffect(() => {
    if (ended) void session.current?.flush();
  }, [ended]);

  useEffect(() => {
    if (!dirty && state.action !== "saving" && !state.deleting) return;
    const token = getAccessToken();
    const warn = (event: BeforeUnloadEvent) => {
      if (token && token === getAccessToken()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, state.action, state.deleting]);

  return {
    ...state, dirty,
    edit: (draft: string) => {
      if (draft.length <= MAX_NOTE_LENGTH) session.current?.edit(draft);
    },
    flush: () => session.current?.flush(),
    retry: () => session.current?.retry(),
    compare: () => session.current?.compare(),
    resolve: (keep: boolean) => session.current?.resolve(keep),
    pauseForDelete: () => session.current?.pauseForDelete(),
    finishDelete: (confirmed: boolean) => session.current?.finishDelete(confirmed),
  };
}
