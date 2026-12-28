import { model, Schema } from "mongoose";

export const MAX_NOTE_LENGTH = 10_000;
// Never evict an idempotency key while the interview can still accept writes.
export const MAX_CREATIONS = 10_000;
export const MAX_ENTRIES = 200;
export const MAX_TIMELINE_LENGTH = 200_000;

export function fitsTimeline(entries: readonly { content: string }[]) {
  return entries.length <= MAX_ENTRIES &&
    entries.reduce((total, entry) => total + entry.content.length, 0) <= MAX_TIMELINE_LENGTH;
}

const entry = new Schema({
  requestId: { type: String, immutable: true, maxlength: 36 },
  content: { type: String, default: "", maxlength: MAX_NOTE_LENGTH, validate: (v: string) => typeof v === "string" },
  phase: { type: String, enum: ["live", "ended", "legacy"], required: true, immutable: true },
  remainingMs: { type: Number, min: 0, default: null, immutable: true },
  // Explicit dates keep a migrated note's original timestamps intact.
  createdAt: { type: Date, required: true, immutable: true },
  updatedAt: { type: Date, required: true },
});

const schema = new Schema(
  {
    interviewId: { type: Schema.Types.ObjectId, ref: "Interview", required: true, immutable: true },
    interviewerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    // Only legacy documents have top-level content. Missing entries must stay absent on reads.
    content: { type: String, maxlength: MAX_NOTE_LENGTH, validate: (v: string) => typeof v === "string" },
    deletedRequestIds: { type: [String], default: undefined },
    entries: { type: [entry], default: undefined, validate: fitsTimeline },
  },
  { timestamps: true, collection: "private_notes" },
);

schema.index({ interviewId: 1 }, { unique: true });

export default model("PrivateNote", schema);
