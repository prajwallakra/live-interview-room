import { createHash } from "node:crypto";
import { z } from "zod";

export const MAX_REPLAY = 2 * 1024 * 1024;
const count = z.int().min(1).max(100_000);
const operation = z.union([
  z.strictObject({ retain: count }),
  z.strictObject({ delete: count }),
  z.strictObject({ insert: z.string().min(1).max(100_000) }),
]);
const language = z.string().min(1).max(40);
const order = { sequence: z.int().positive(), elapsedMs: z.int().nonnegative().max(480 * 60_000) };
const event = z.discriminatedUnion("type", [
  z.strictObject({ ...order, type: z.literal("edit"), actor: z.enum(["candidate", "interviewer"]),
    operations: z.array(operation).min(1).max(3) }),
  z.strictObject({ ...order, type: z.literal("language"), actor: z.literal("interviewer"), language }),
]);
const schema = z.strictObject({
  version: z.literal(1), revision: z.int().nonnegative(), partial: z.boolean(),
  initialCode: z.string().max(100_000), initialLanguage: language,
  events: z.array(event).max(30_000), digest: z.string().length(64),
});
type Event = z.infer<typeof event>;
type Operation = z.infer<typeof operation>;
type History = z.infer<typeof schema>;

function digest(code: string, mode: string) {
  return createHash("sha256").update(JSON.stringify([code, mode])).digest("hex");
}

// One canonical replacement per accepted transaction, in UTF-16 offsets.
// Handles multi-cursor changes and replacements without retaining CRDT identifiers.
function changes(before: string, after: string) {
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < limit - start && before[before.length - tail - 1] === after[after.length - tail - 1]) tail++;
  const ops: Operation[] = [];
  if (start) ops.push({ retain: start });
  if (before.length > start + tail) ops.push({ delete: before.length - start - tail });
  if (after.length > start + tail) ops.push({ insert: after.slice(start, after.length - tail) });
  return ops;
}

export function decodeRecording(bytes: Uint8Array, revision: number) {
  if (!bytes.length || bytes.length > MAX_REPLAY) throw new Error("Invalid recording size");
  const history = schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (history.revision !== revision) throw new Error("Recording revision mismatch");
  let code = history.initialCode;
  let mode = history.initialLanguage;
  let elapsed = 0;
  for (const [index, item] of history.events.entries()) {
    if (item.sequence !== index + 1 || item.elapsedMs < elapsed) throw new Error("Invalid event order");
    elapsed = item.elapsedMs;
    if (item.type === "language") mode = item.language;
    else {
      let cursor = 0;
      let next = "";
      for (const op of item.operations) {
        if ("insert" in op) next += op.insert;
        else {
          if ("retain" in op) next += code.slice(cursor, cursor + op.retain);
          cursor += "retain" in op ? op.retain : op.delete;
          if (cursor > code.length) throw new Error("Invalid text offset");
        }
      }
      code = next + code.slice(cursor);
      if (code.length > 100_000) throw new Error("Invalid text size");
    }
  }
  if (digest(code, mode) !== history.digest) throw new Error("Recording mismatch");
  return { history, code, mode, elapsed };
}

export class Recording {
  private size: number;

  private constructor(private data: History, private code: string, private mode: string) {
    this.size = Buffer.byteLength(JSON.stringify(data)) + 64; // revision growth and BSON framing
  }

  static start(code: string, mode: string) {
    return new Recording({ version: 1, revision: 0, partial: false, initialCode: code,
      initialLanguage: mode, events: [], digest: digest(code, mode) }, code, mode);
  }

  static restore(bytes: Uint8Array, revision: number, code: string, language: string) {
    const restored = decodeRecording(bytes, revision);
    if (code !== restored.code || language !== restored.mode) restored.history.partial = true;
    return new Recording(restored.history, restored.code, restored.mode);
  }

  private append(item: Event) {
    const events = this.data.events;
    item.elapsedMs = Math.max(events.at(-1)?.elapsedMs ?? 0, Math.floor(item.elapsedMs));
    this.size += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (this.size > MAX_REPLAY || events.length >= 30_000 || !Number.isSafeInteger(item.elapsedMs)) {
      this.data.partial = true;
      return false;
    }
    events.push(item);
    return true;
  }

  edit(code: string, actor: "candidate" | "interviewer", elapsedMs: number) {
    if (this.data.partial || code === this.code) return;
    if (this.append({ type: "edit", actor, elapsedMs, sequence: this.data.events.length + 1,
      operations: changes(this.code, code) })) this.code = code;
  }

  changeLanguage(language: string, elapsedMs: number) {
    if (this.data.partial || language === this.mode) return;
    if (this.append({ type: "language", actor: "interviewer", elapsedMs,
      sequence: this.data.events.length + 1, language })) this.mode = language;
  }

  // Freeze the whole bounded prefix before yielding. Replacing it in the same
  // revision-guarded $set as the snapshot makes even a lost acknowledgement safe.
  frame(revision: number, code: string, language: string) {
    if (this.code !== code || this.mode !== language) this.data.partial = true;
    return Buffer.from(JSON.stringify({ ...this.data, revision, digest: digest(this.code, this.mode) }));
  }
}
