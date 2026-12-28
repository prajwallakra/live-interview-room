import { useEffect, useRef, useState } from "react";
import { getAccessToken } from "@/features/authentication/services/auth-storage";
import { InterviewApiError } from "@/features/interview-management/services/interview.api";
import { createTimelineSession, type TimelineSession } from "../services/note-session";
import { privateNotesApi } from "../services/private-notes.api";
import type { Timeline } from "../types/private-note.types";
import { noteError } from "../utils/notes";

type Status = "loading" | "ready" | "loadFailed" | "saving" | "failed" | "conflict" | "waiting" | "limit" | "unavailable";

export function useTimeline(id: string, ended: boolean) {
  const [loaded, setLoaded] = useState<{ timeline: Timeline; session: TimelineSession }>();
  const [status, setStatus] = useState<Status>("loading");
  const [draft, setDraft] = useState("");
  const [delay, setDelay] = useState(0);
  const [reload, setReload] = useState(0);
  const token = useRef<string | null>(null);
  const queue = useRef<TimelineSession | null>(null);
  const startedLive = useRef(false);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    token.current ??= getAccessToken();
    if (token.current && token.current === getAccessToken()) {
      const owner = token.current;
      const session: TimelineSession = queue.current ??= createTimelineSession(
        id, privateNotesApi, () => owner === getAccessToken(), noteError,
        timeline => setLoaded({ timeline, session }),
        () => {
          setLoaded(undefined);
          setDraft("");
          setStatus("unavailable");
        },
      );
      session.refresh(controller.signal).then(() => {
        if (controller.signal.aborted || token.current !== getAccessToken()) return;
        setStatus("ready");
      }).catch((cause) => {
        if (!controller.signal.aborted)
          setStatus(noteError(cause) === "unavailable" ? "unavailable" : "loadFailed");
      });
    }
    return () => controller.abort();
  }, [id, reload]);

  useEffect(() => {
    if (status !== "waiting") return;
    const timeout = setTimeout(() => setStatus("ready"), delay * 1000);
    return () => clearTimeout(timeout);
  }, [status, delay]);

  useEffect(() => {
    if (!draft) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);

  async function add() {
    if (status !== "ready" && status !== "failed" && status !== "limit") return;
    if (!loaded || !draft.trim() || saving.current || !token.current || token.current !== getAccessToken()) return;
    // Keep the same key after a lost response, clock retry or version refresh.
    if (ended && startedLive.current &&
        !window.confirm("The interview ended. Submit this draft as an after-interview entry?")) return;
    saving.current = true;
    setStatus("saving");
    try {
      await loaded.session.add(draft);
      if (token.current !== getAccessToken()) return;
      setDraft("");
      setStatus("ready");
    } catch (cause) {
      if (cause instanceof InterviewApiError && cause.status === 503) {
        const seconds = Number(cause.retryAfter);
        setDelay(Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 2);
        setStatus("waiting");
      } else if (cause instanceof InterviewApiError && cause.status === 413) {
        setStatus("limit");
      } else {
        const reason = noteError(cause);
        setStatus(reason === "network" ? "failed" : reason);
      }
    } finally {
      saving.current = false;
    }
  }

  return {
    loaded, draft, status, delay, add,
    setDraft(value: string) {
      if (!draft) startedLive.current = !ended;
      if (!value && status !== "waiting") {
        loaded?.session.discardCreation();
        if (status === "limit") setStatus("ready");
      }
      setDraft(value);
    },
    refresh() {
      setStatus("loading");
      setReload(n => n + 1);
    },
    discard() {
      loaded?.session.discardCreation();
      setDraft("");
      setStatus("ready");
    },
  };
}
