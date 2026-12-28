export type PrivateNote = {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  version: string;
};

export type NoteState = {
  saved: PrivateNote | null | undefined;
  draft: string;
  action: "loading" | "idle" | "saving" | "checking" | "failed" | "limit" | "conflict" | "unavailable";
  deleting: boolean;
  compareFailed: boolean;
  remote: PrivateNote | null | undefined;
};

export type TimelineEntry = Omit<PrivateNote, "version"> & {
  phase: "live" | "ended" | "legacy";
  remainingMs: number | null;
};

export type Timeline = {
  entries: TimelineEntry[];
  version: string | null;
};
