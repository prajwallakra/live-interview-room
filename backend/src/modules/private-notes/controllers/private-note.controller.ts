import type { ErrorRequestHandler, Request, Response } from "express";
import {
  InterviewConflictError,
  InterviewNotFoundError,
} from "../../interview-management/services/interview.service.js";
import {
  appendNoteEntry, changeNoteEntry, getNote, NoteClockError, NoteConflictError,
  timelineEntries, TimelineLimitError,
} from "../services/private-note.service.js";
import { newEntryInput, noteInput, parseVersion } from "../validators/private-note.validation.js";

function fail(res: Response, status: number, message: string) {
  res.status(status).json({ success: false, message });
}

// Malformed JSON may include private text in the parser's error message.
export const noteBodyError: ErrorRequestHandler = (error, _req, res, _next) => {
  res.set("Cache-Control", "private, no-store");
  if (error?.status === 413) return fail(res, 413, "Request body too large.");
  fail(res, 400, "Invalid note request.");
};

function respond(res: Response, note: Awaited<ReturnType<typeof getNote>>, status = 200) {
  if (!note) {
    // Avoid Express generating a weak ETag for an absent document.
    res.type("json").end(JSON.stringify({ success: true, data: { entries: [], version: null } }));
    return;
  }
  const entries = timelineEntries(note).map(({ _id, content, phase, remainingMs, createdAt, updatedAt }) =>
    ({ id: String(_id), content, phase, remainingMs, createdAt, updatedAt }));
  const version = `"${note._id}:${note.__v}"`;
  res.set("ETag", version);
  res.status(status).json({ success: true, data: { entries, version } });
}

export async function privateNotes(req: Request, res: Response): Promise<void> {
  const owner = req.authUserId;
  if (!owner) return fail(res, 401, "Authentication required.");
  const id = req.params.id;
  if (typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id))
    return fail(res, 404, "Interview not found.");

  try {
    if (req.method === "GET" || req.method === "HEAD") return respond(res, await getNote(owner, id));

    const match = req.get("If-Match");
    const none = req.get("If-None-Match");
    if (match === undefined && none === undefined)
      return fail(res, 428, "A note version or creation precondition is required.");

    const version = parseVersion(match);
    const first = req.method === "POST" && none === "*" && match === undefined;
    if (!first && (!version || none !== undefined))
      return fail(res, 400, "Invalid note precondition.");

    if (req.method === "POST") {
      const input = newEntryInput.safeParse(req.body);
      if (!input.success) return fail(res, 400, "Provide a request UUID and plain text up to 10,000 characters.");
      const result = await appendNoteEntry(owner, id, input.data, version ?? null);
      res.location(`/api/interviews/${id}/notes/${result.entryId}`);
      return respond(res, result.note, result.replayed ? 200 : 201);
    }

    const noteId = req.params.noteId;
    if (typeof noteId !== "string" || !/^[a-f0-9]{24}$/i.test(noteId))
      return fail(res, 404, "Note not found.");
    if (!version) return fail(res, 400, "Invalid note precondition.");
    let content: string | null = null;
    if (req.method === "PUT") {
      const input = noteInput.safeParse(req.body);
      if (!input.success) return fail(res, 400, "Provide only plain text content up to 10,000 characters.");
      content = input.data.content;
    } else if (req.method !== "DELETE" || req.body !== undefined) {
      return fail(res, 400, "Invalid delete request.");
    }
    respond(res, await changeNoteEntry(owner, id, noteId, content, version));
  } catch (error) {
    if (error instanceof NoteClockError) {
      res.set("Access-Control-Expose-Headers", "Retry-After").set("Retry-After", "2");
      return fail(res, 503, "Interview time is not confirmed. Keep your draft and retry.");
    }
    if (error instanceof TimelineLimitError) return fail(res, 413, "Private notes timeline limit reached.");
    if (error instanceof InterviewNotFoundError) return fail(res, 404, error.message);
    if (error instanceof InterviewConflictError) return fail(res, 409, error.message);
    if (error instanceof NoteConflictError)
      return fail(res, 412, "Notes changed since your last read. Reload before saving or deleting.");
    fail(res, 500, "Private notes request could not be completed.");
  }
}
