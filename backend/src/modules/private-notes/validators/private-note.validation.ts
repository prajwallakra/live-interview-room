import { z } from "zod";
import { MAX_NOTE_LENGTH } from "../models/private-note.model.js";

// Match Mongoose maxlength and the browser textarea's UTF-16 length.
export const noteInput = z.strictObject({
  content: z.string().refine((text) => text.length <= MAX_NOTE_LENGTH),
});

export type NoteVersion = { _id: string; __v: number };

// Match one strong tag. The document ID changes on deletion and recreation.
export function parseVersion(tag: string | undefined): NoteVersion | undefined {
  const match = tag?.match(/^"([a-f0-9]{24}):(0|[1-9][0-9]{0,15})"$/);
  if (!match?.[1]) return;
  const revision = Number(match[2]);
  if (Number.isSafeInteger(revision)) return { _id: match[1], __v: revision };
}

export const newEntryInput = noteInput.extend({
  requestId: z.string().uuid().toLowerCase(),
});
