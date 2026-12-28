import { Recording, decodeRecording } from "../../session-replay/services/recording.js";
import { mongo, Types } from "mongoose";
import { deadlineAt } from "../../interview-timer/utils/deadline.js";
import Interview from "../../interview-management/models/interview.model.js";
import { LiveDocument, MAX_STATE } from "./document.js";

export type Frame = { replayData?: Buffer; codeSnapshot: Buffer; programmingLanguage: string; snapshotRevision: number };
export type SaveState = "pending" | "saved" | "retrying";

export async function loadDocument(id: string) {
  // Read native BSON to distinguish absent legacy fields from corrupt data
  // that schema casting might coerce to an empty buffer.
  const row = await Interview.collection.findOne(
    { _id: new Types.ObjectId(id), status: "live" },
    {
      projection: {
        replayData: 1, codeSnapshot: 1, snapshotRevision: 1, snapshotSavedAt: 1, programmingLanguage: 1,
        startedAt: 1, durationMinutes: 1,
      },
    },
  );
  if (!row) throw new Error("Interview unavailable");
  // Legacy or malformed timing metadata must never authorize writes.
  let deadline: number | undefined;
  try {
    deadline = deadlineAt(row.startedAt, row.durationMinutes);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  const { codeSnapshot, snapshotRevision, snapshotSavedAt, programmingLanguage: language } = row;
  if (typeof language !== "string" || !language.trim() || language.length > 40)
    throw new Error("Invalid interview language");
  const started = row.startedAt?.getTime?.() ?? NaN;
  const restore = (revision: number, code?: string) => {
    if (!(row.replayData instanceof mongo.Binary)) return {};
    try {
      const bytes = row.replayData.value();
      const initial = code ?? decodeRecording(bytes, 0).history.initialCode;
      return { recording: Recording.restore(bytes, revision, initial, language), initial };
    } catch {
      // Never let corrupt optional history prevent recovery of a valid live snapshot.
      console.warn("Recording could not be restored.");
      return {};
    }
  };
  if (codeSnapshot === undefined && snapshotRevision === undefined && snapshotSavedAt === undefined) {
    const { recording, initial } = restore(0);
    return { deadline, started, recording, document: new LiveDocument(language, undefined, initial), language, revision: 0 };
  }
  if (
    !(codeSnapshot instanceof mongo.Binary) ||
    codeSnapshot.sub_type !== 0 ||
    codeSnapshot.length() > MAX_STATE ||
    !Number.isSafeInteger(snapshotRevision) ||
    snapshotRevision < 1 ||
    !(snapshotSavedAt instanceof Date) ||
    !Number.isFinite(snapshotSavedAt.getTime())
  )
    throw new Error("Invalid saved interview");
  const document = new LiveDocument(language, codeSnapshot.value());
  return {
    deadline, started, document,
    recording: restore(snapshotRevision, document.code()).recording,
    language,
    revision: snapshotRevision as number,
  };
}

export async function saveDocument(id: string, frame: Frame) {
  if (
    !frame.codeSnapshot.length ||
    frame.codeSnapshot.length > MAX_STATE ||
    !Number.isSafeInteger(frame.snapshotRevision) ||
    frame.snapshotRevision < 1
  )
    throw new Error("Invalid snapshot");
  const result = await Interview.updateOne(
    {
      _id: id,
      status: "live",
      $or: [
        {
          snapshotRevision: { $exists: false },
          codeSnapshot: { $exists: false },
          snapshotSavedAt: { $exists: false },
        },
        { snapshotRevision: { $lt: frame.snapshotRevision } },
      ],
    },
    { $set: frame, $currentDate: { snapshotSavedAt: true } },
    { runValidators: true, timestamps: false, writeConcern: { w: "majority" } },
  );
  // A lost acknowledgement can leave the exact frame already committed.
  if (
    result.matchedCount !== 1 &&
    !(await Interview.exists({ _id: id, status: "live", ...frame }).readConcern("majority"))
  )
    throw new Error("Snapshot revision conflict");
}

export class SnapshotWriter {
  private accepted: number;
  private persisted: number;
  private timer: NodeJS.Timeout | undefined;
  private firstChange: number | undefined;
  private writing: Promise<void> | undefined;
  private failures = 0;

  constructor(
    revision: number,
    private readonly write: (revision: number) => Promise<void>,
    private readonly notify: (state: SaveState) => void,
  ) {
    this.accepted = this.persisted = revision;
  }

  get state(): SaveState {
    return this.failures ? "retrying" : this.accepted === this.persisted ? "saved" : "pending";
  }

  changed() {
    const clean = this.state === "saved";
    this.accepted++;
    this.firstChange ??= Date.now();
    if (clean) this.notify("pending");
    if (!this.writing && !this.failures) this.schedule();
  }

  private schedule() {
    clearTimeout(this.timer);
    const delay = this.failures
      ? Math.min(30_000, 1000 * 2 ** (this.failures - 1))
      : Math.min(750, Math.max(0, (this.firstChange ?? Date.now()) + 5000 - Date.now()));
    this.timer = setTimeout(() => {
      // A failed write keeps the dirty revision and schedules another attempt.
      void this.save().catch(() => {});
    }, delay);
    this.timer.unref();
  }

  private save(): Promise<void> {
    if (this.writing) return this.writing;
    clearTimeout(this.timer);
    const revision = this.accepted;
    this.firstChange = undefined;
    this.writing = this.write(revision)
      .then(
        () => {
          this.persisted = revision;
          this.failures = 0;
        },
        (error: unknown) => {
          if (!this.failures) console.error("Interview snapshot save failed. Retrying.");
          this.failures++;
          throw error;
        },
      )
      .finally(() => {
        this.writing = undefined;
        if (this.accepted !== this.persisted) this.schedule();
        this.notify(this.state);
      });
    return this.writing;
  }

  async flush() {
    while (this.persisted !== this.accepted) await this.save();
    return this.persisted;
  }
}
