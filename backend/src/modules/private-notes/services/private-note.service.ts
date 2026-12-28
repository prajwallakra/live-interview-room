import { mongo, Types } from "mongoose";
import Interview from "../../interview-management/models/interview.model.js";
import {
  InterviewConflictError,
  InterviewNotFoundError,
} from "../../interview-management/services/interview.service.js";
import { deadlineAt, interviewClock } from "../../interview-timer/utils/deadline.js";
import PrivateNote, { fitsTimeline, MAX_CREATIONS } from "../models/private-note.model.js";
import { newEntryInput, type NoteVersion } from "../validators/private-note.validation.js";

export class NoteConflictError extends Error {}

async function authorizedInterview(interviewerId: string, interviewId: string) {
  const interview = await Interview.findOne({
    _id: interviewId,
    interviewerId,
    deletedAt: { $exists: false },
  }).select("_id status startedAt durationMinutes").lean();
  if (!interview) throw new InterviewNotFoundError();
  if (interview.status !== "live" && interview.status !== "ended")
    throw new InterviewConflictError("Notes are available only for live or ended interviews.");
  return interview;
}

async function noteScope(interviewerId: string, interviewId: string) {
  const interview = await authorizedInterview(interviewerId, interviewId);
  return { interviewId: interview._id, interviewerId };
}

export async function getNote(owner: string, id: string) {
  return PrivateNote.findOne(await noteScope(owner, id)).exec();
}

// A null replacement deletes one entry. The revision guards the entire read/modify/write,
// including lazy conversion, aggregate validation and retirement of the creation UUID.
export async function changeNoteEntry(
  owner: string, id: string, noteId: string, content: string | null, version: NoteVersion,
) {
  const scope = await noteScope(owner, id);
  const filter = { ...scope, _id: version._id, __v: version.__v };
  const current = await PrivateNote.findOne(filter);
  if (!current) throw new NoteConflictError();
  const entries = timelineEntries(current);
  const index = entries.findIndex(item => item._id.equals(noteId));
  const entry = entries[index];
  if (!entry) throw new NoteConflictError();

  if (content === null) {
    entries.splice(index, 1);
  } else {
    entry.content = content;
    entry.updatedAt = new Date();
    if (!fitsTimeline(entries)) throw new TimelineLimitError();
  }
  const note = await PrivateNote.findOneAndUpdate(filter, {
    $set: { entries },
    $unset: { content: 1 },
    $inc: { __v: 1 },
    ...(content === null && entry.requestId ? { $addToSet: { deletedRequestIds: entry.requestId } } : {}),
  }, { returnDocument: "after", runValidators: true });
  if (!note) throw new NoteConflictError();
  return note;
}

export class NoteClockError extends Error {
  readonly retryable = true;
}
export class TimelineLimitError extends Error {}

type Note = InstanceType<typeof PrivateNote>;

// The legacy document ID gives the first entry a stable ID even before conversion.
export function timelineEntries(note: Note) {
  if (note.entries) return note.entries.map(entry => entry.toObject());
  if (typeof note.content !== "string") throw new NoteConflictError();
  return [{
    _id: note._id, content: note.content, phase: "legacy" as const, remainingMs: null,
    createdAt: note.createdAt, updatedAt: note.updatedAt, requestId: undefined,
  }];
}

async function creationTime(owner: string, interview: Awaited<ReturnType<typeof authorizedInterview>>) {
  if (interview.status === "ended")
    return { phase: "ended" as const, remainingMs: null, createdAt: new Date() };

  await interviewClock.refreshIfNeeded();
  // The interview may have ended while loading the timeline or refreshing the clock.
  // Ask the client to retry explicitly instead of silently changing the capture phase.
  const current = await authorizedInterview(owner, String(interview._id));
  if (current.status !== "live" || !current.startedAt) throw new NoteClockError();
  const time = interviewClock.check(deadlineAt(current.startedAt, current.durationMinutes));
  if (time.state !== "running" || time.remainingMs > current.durationMinutes * 60_000)
    throw new NoteClockError();
  return {
    phase: "live" as const,
    remainingMs: Math.ceil(time.remainingMs),
    createdAt: new Date(time.serverNow),
  };
}

// A null version means If-None-Match: *, never an unconditional write.
export async function appendNoteEntry(owner: string, id: string, input: unknown, version: NoteVersion | null) {
  const { requestId, content } = newEntryInput.parse(input);
  const interview = await authorizedInterview(owner, id);
  const scope = { interviewId: interview._id, interviewerId: owner };
  const current = await PrivateNote.findOne(scope);
  const replay = (note: Note | null) => {
    const entry = note?.entries?.find(item => item.requestId === requestId);
    if (!note || !entry || entry.content !== content) throw new NoteConflictError();
    return { note, entryId: entry._id, replayed: true };
  };
  if (current?.deletedRequestIds?.includes(requestId)) throw new NoteConflictError();
  if (current?.entries?.some(item => item.requestId === requestId)) return replay(current);
  if (version === null) {
    if (current) throw new NoteConflictError();
  } else if (!current || !current._id.equals(version._id) || current.__v !== version.__v) {
    throw new NoteConflictError();
  }

  const previous = current?.entries ?? (current ? timelineEntries(current) : []);
  const used = (current?.deletedRequestIds?.length ?? 0) + previous.filter(e => e.requestId).length;
  if (used >= MAX_CREATIONS || !fitsTimeline([...previous, { content }])) throw new TimelineLimitError();
  if (!current) await PrivateNote.init();
  const time = await creationTime(owner, interview);
  const entry = { _id: new Types.ObjectId(), requestId, content, ...time, updatedAt: time.createdAt };
  if (!current) {
    try {
      const note = await PrivateNote.create({ ...scope, entries: [entry] });
      return { note, entryId: entry._id, replayed: false };
    } catch (error) {
      if (!(error instanceof mongo.MongoServerError && error.code === 11000)) throw error;
      return replay(await PrivateNote.findOne(scope));
    }
  }

  // The revision guards both the aggregate size check and the one-time legacy conversion.
  // MongoDB array order is the creation order, even for equal or corrected clock samples.
  const note = await PrivateNote.findOneAndUpdate(
    { ...scope, _id: current._id, __v: current.__v, "entries.requestId": { $ne: requestId } },
    {
      ...(current.entries
        ? { $push: { entries: entry } }
        : { $set: { entries: [...previous, entry] }, $unset: { content: 1 } }),
      $inc: { __v: 1 },
    },
    { returnDocument: "after", runValidators: true },
  );
  if (!note) return replay(await PrivateNote.findOne(scope));
  return { note, entryId: entry._id, replayed: false };
}
