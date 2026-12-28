import type { NoteState, PrivateNote, Timeline } from "../types/private-note.types";

import type { privateNotesApi } from "./private-notes.api";

type NoteClient = {
  read: (signal: AbortSignal) => Promise<PrivateNote | null>;
  save: (content: string, version?: string, baseline?: PrivateNote) => Promise<PrivateNote>;
  remove: (version: string, baseline: PrivateNote) => Promise<unknown>;
  error: (cause: unknown) => "unavailable" | "conflict" | "limit" | "network";
  authorized: () => boolean;
};

export const initialNotes: NoteState = {
  saved: undefined, draft: "", action: "loading", deleting: false, remote: undefined, compareFailed: false,
};

// Each editor owns its draft and debounce timer. Async callbacks always see
// the latest draft, even before React has rendered the last input event.
export function createNoteSession(api: NoteClient, notify: (state: NoteState) => void) {
  let state = initialNotes;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempted: string | undefined;
  let confirming = false;
  let detached = false;
  let queued = false;
  let retried = false;
  const reads = new AbortController();

  function update(patch: Partial<NoteState>) {
    state = { ...state, ...patch };
    if (!detached) notify(state);
  }

  function fail(cause: unknown) {
    clearTimeout(timer);
    queued = false;
    const reason = api.error(cause);
    if (reason === "unavailable") {
      update({ ...initialNotes, action: "unavailable" });
    } else if (reason === "limit") {
      update({ action: "limit" });
    } else if (reason === "conflict") {
      update({ action: "conflict", deleting: false, remote: undefined });
    } else {
      update({ action: "failed" });
      // One automatic reconciliation per outage. Further retries need online or user action.
      if (!detached && !retried && state.saved !== undefined) {
        retried = true;
        timer = setTimeout(retry, 2000);
      }
    }
  }

  async function flush() {
    if (confirming || !api.authorized()) return;
    if (state.action === "saving") {
      queued = true;
      return;
    }
    if (state.action !== "idle" || state.saved === undefined) return;
    clearTimeout(timer);
    queued = false;
    const { saved, draft, deleting } = state;
    if (!deleting && draft === (saved?.content ?? "")) return;
    update({ action: "saving" });
    try {
      if (deleting) {
        if (saved) await api.remove(saved.version, saved);
        update({ saved: null, draft: "", deleting: false, action: "idle" });
      } else {
        attempted = draft;
        const note = await api.save(draft, saved?.version, saved ?? undefined);
        // Never replace the draft with an older acknowledgement.
        update({ saved: note, action: "idle" });
      }
      attempted = undefined;
      retried = false;
      if (queued || state.deleting) void flush();
    } catch (cause) {
      // A definite rejection of the old text must not cancel a newer debounce or deletion.
      if (!deleting && api.error(cause) === "limit" && (draft !== state.draft || state.deleting)) {
        attempted = undefined;
        update({ action: "idle" });
        if (queued || state.deleting) void flush();
        return;
      }
      fail(cause);
    }
  }

  async function read(mode: "load" | "retry" | "compare") {
    if (detached || !api.authorized()) return;
    clearTimeout(timer);
    update({ action: mode === "load" ? "loading" : "checking", compareFailed: false });
    try {
      const remote = await api.read(reads.signal);
      if (detached || !api.authorized()) return;
      if (mode === "load") {
        update({ saved: remote, draft: remote?.content ?? "", action: "idle" });
        return;
      }
      // Two absent notes do not prove the first insert never committed and was
      // subsequently deleted. Only retry a write against a known, unchanged tag.
      const unchanged = remote !== null && state.saved != null &&
        (remote.version === state.saved.version || sameEntry(remote, state.saved));
      // Matching text can confirm the desired result, but cannot authorize a
      // queued delete or newer edit against a potentially different generation.
      const satisfied = state.deleting
        ? remote === null
        : remote !== null && remote.content === attempted && state.draft === attempted;
      if (mode === "compare" || (!unchanged && !satisfied)) {
        update({ action: "conflict", remote, deleting: false });
        return;
      }
      attempted = undefined;
      update({ saved: remote, action: "idle" });
      if (!state.deleting && state.draft === (remote?.content ?? "")) retried = false;
      void flush();
    } catch (cause) {
      if (detached) return;
      if (mode === "compare" && api.error(cause) !== "unavailable")
        update({ action: "conflict", remote: undefined, compareFailed: true });
      else fail(cause);
    }
  }

  function retry() {
    if (state.action === "limit") {
      update({ action: "idle" });
      void flush();
    } else if (state.action === "failed") void read(state.saved === undefined ? "load" : "retry");
  }

  function edit(draft: string) {
    if (state.saved === undefined || state.deleting || detached) return;
    update({ draft, action: state.action === "limit" ? "idle" : state.action });
    if (state.action !== "idle" && state.action !== "saving") return;
    clearTimeout(timer);
    queued = false;
    timer = setTimeout(flush, 800);
  }

  function resolve(keepDraft: boolean) {
    const { remote, draft } = state;
    if (state.action !== "conflict" || remote === undefined || (keepDraft && !remote)) return;
    attempted = undefined;
    retried = false;
    update({ saved: remote, draft: keepDraft ? draft : remote?.content ?? "", remote: undefined, action: "idle" });
    if (keepDraft) void flush();
  }

  return {
    load: (initial?: PrivateNote) => {
      if (!initial) return read("load");
      update({ saved: initial, draft: initial.content, action: "idle" });
    },
    edit, flush, retry, resolve,
    compare: () => read("compare"),
    pauseForDelete() {
      confirming = true;
      clearTimeout(timer);
      queued = false;
    },
    finishDelete(confirmed: boolean) {
      confirming = false;
      if (confirmed && state.action !== "conflict" && state.action !== "unavailable")
        update({ deleting: true });
      if (state.action === "failed" || state.action === "limit") retry();
      else void flush();
    },
    close() {
      detached = true;
      reads.abort();
      clearTimeout(timer);
      confirming = false;
      void flush();
    },
  };
}

// The document version may advance for a different entry. Never rebase an
// editor over a changed or deleted target just because we have a newer ETag.
function sameEntry(a: PrivateNote, b: PrivateNote) {
  return !!a.id && a.id === b.id && a.content === b.content && a.updatedAt === b.updatedAt;
}

class EntryConflict extends Error {}

export function createTimelineSession(
  id: string,
  api: typeof privateNotesApi,
  authorized: () => boolean,
  error: NoteClient["error"],
  publish: (timeline: Timeline) => void,
  onUnavailable?: () => void,
) {
  let latest: Timeline | undefined;
  let tail = Promise.resolve();
  let creationId: string | undefined;
  let denied: unknown;

  function checkOwner() {
    if (denied) throw denied;
    if (!authorized()) throw new Error("Interview session changed");
  }

  // Queue reads too, so a slow comparison cannot roll the document version back.
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(() => {
      checkOwner();
      return work();
    });
    // Authorization applies to the whole interview. Stop queued requests before
    // the next editor can dispatch, including any flush triggered by unmount.
    tail = result.then(() => {}, cause => {
      if (!denied && error(cause) === "unavailable") {
        denied = cause;
        latest = undefined;
        onUnavailable?.();
      }
    });
    return result;
  }

  function accept(result: Timeline) {
    checkOwner();
    latest = result;
    publish(result);
    return result;
  }

  async function read(signal: AbortSignal) {
    const result = await api.get(id, signal);
    signal.throwIfAborted();
    return accept(result);
  }

  function select(noteId: string): PrivateNote | null {
    const entry = latest?.entries.find(item => item.id === noteId);
    return entry && latest?.version ? { ...entry, version: latest.version } : null;
  }

  async function change(noteId: string, baseline: PrivateNote, content: string | null) {
    for (let attempt = 0; ; attempt++) {
      const current = select(noteId);
      if (!current || !sameEntry(current, baseline)) throw new EntryConflict();
      try {
        const result = content === null
          ? await api.remove(id, noteId, current.version)
          : await api.save(id, noteId, content, current.version);
        accept(result);
        return select(noteId);
      } catch (cause) {
        if (attempt || error(cause) !== "conflict") throw cause;
        checkOwner();
        await read(new AbortController().signal);
      }
    }
  }

  return {
    refresh: (signal: AbortSignal) => enqueue(() => read(signal)),
    discardCreation() { creationId = undefined; },
    add(content: string) {
      creationId ??= crypto.randomUUID();
      const key = creationId;
      return enqueue(async () => {
        if (!latest) throw new Error("Timeline not loaded");
        const timeline = accept(await api.add(id, content, key, latest.version));
        creationId = undefined;
        return timeline;
      });
    },
    editor(noteId: string): NoteClient {
      return {
        authorized: () => !denied && authorized(),
        error: cause => cause instanceof EntryConflict ? "conflict" : error(cause),
        read: signal => enqueue(async () => {
          await read(signal);
          return select(noteId);
        }),
        save: (content, _tag, baseline) => enqueue(async () => {
          if (!baseline) throw new EntryConflict();
          const saved = await change(noteId, baseline, content);
          if (!saved) throw new EntryConflict();
          return saved;
        }),
        remove: (_tag, baseline) => enqueue(() => change(noteId, baseline, null)),
      };
    },
  };
}

export type TimelineSession = ReturnType<typeof createTimelineSession>;
