import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose, { Types } from "mongoose";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import { InterviewNotFoundError } from "../../src/modules/interview-management/services/interview.service.js";
import { interviewClock } from "../../src/modules/interview-timer/utils/deadline.js";
import PrivateNote, { fitsTimeline } from "../../src/modules/private-notes/models/private-note.model.js";
import {
  appendNoteEntry, changeNoteEntry, getNote, NoteClockError, NoteConflictError,
  timelineEntries, TimelineLimitError,
} from "../../src/modules/private-notes/services/private-note.service.js";
import { newEntryInput } from "../../src/modules/private-notes/validators/private-note.validation.js";

const port = process.env.TEST_MONGO_PORT;
const draft = (content = "Observation") => ({ requestId: randomUUID(), content });
const version = (note: InstanceType<typeof PrivateNote>) => ({ _id: String(note._id), __v: note.__v });

test("strict timeline input and entry count", () => {
  for (const extra of [{ remainingMs: 10 }, { createdAt: new Date() }, { phase: "ended" },
    { interviewerId: "spoof" }, { requestId: "invalid" }, { content: "a".repeat(10001) }])
    assert.equal(newEntryInput.safeParse({ ...draft(), ...extra }).success, false);
  const entries = Array(200).fill({ content: "" });
  assert.ok(fitsTimeline(entries));
  assert.ok(!fitsTimeline([...entries, { content: "" }]));
});

test("timeline persistence", { skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port" }, async t => {
  assert.match(port!, /^\d{1,5}$/);
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/timeline_" + new Types.ObjectId());
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await PrivateNote.init();
  const owner = String(new Types.ObjectId());
  const start = new Date("2026-01-01T00:00:00Z");
  async function room(status: "live" | "ended" = "live") {
    const interview = await Interview.create({
      interviewerId: owner, title: "Timeline", problemStatement: "Queue", durationMinutes: 30,
      startedAt: start, status, invitationTokenHash: randomUUID(), invitationExpiresAt: start,
    });
    return String(interview._id);
  }
  const createLegacy = (id: string, content: string) =>
    PrivateNote.create({ interviewerId: owner, interviewId: id, content });

  await t.test("real MongoDB clock and read-only capture fields", async () => {
    const id = await room();
    await Interview.updateOne({ _id: id }, { $currentDate: { startedAt: true } });
    const { note } = await appendNoteEntry(owner, id, draft(), null);
    const entry = note.entries![0]!;
    const remaining = entry.remainingMs!;
    assert.ok(remaining > 0 && remaining <= 1_800_000);
    const created = entry.createdAt.getTime();
    entry.set({ remainingMs: 1, phase: "ended", createdAt: new Date(0) });
    assert.equal(entry.remainingMs, remaining);
    assert.equal(entry.phase, "live");
    assert.equal(entry.createdAt.getTime(), created);
  });

  t.mock.method(interviewClock, "refreshIfNeeded", () => undefined);

  await t.test("server deadline, immutable capture, concurrent first insert and append retries", async t => {
    const id = await room();
    let elapsed = 1234;
    t.mock.method(interviewClock, "check", (deadline: number) => {
      assert.equal(deadline, start.getTime() + 1_800_000);
      const serverNow = start.getTime() + elapsed;
      return { state: "running", serverNow, remainingMs: deadline - serverNow };
    });
    const first = draft();
    const creates = await Promise.all(Array.from({ length: 6 }, () => appendNoteEntry(owner, id, first, null)));
    assert.equal(creates.filter(r => !r.replayed).length, 1);
    assert.equal(new Set(creates.map(r => String(r.entryId))).size, 1);
    const tag = version(creates[0]!.note);
    elapsed += 3000;
    const second = draft("second");
    const appends = await Promise.all(Array.from({ length: 6 }, () => appendNoteEntry(owner, id, second, tag)));
    assert.equal(appends.filter(r => !r.replayed).length, 1);
    const note = await PrivateNote.findById(tag._id).orFail();
    assert.equal(note.__v, 1);
    assert.deepEqual(note.entries!.map(e => e.remainingMs), [1798766, 1795766]);
    assert.equal(note.entries![0]!.createdAt.getTime(), start.getTime() + 1234);
    assert.ok((await appendNoteEntry(owner, id, first, null)).replayed);
    await assert.rejects(appendNoteEntry(owner, id, draft(), tag), NoteConflictError);
    await assert.rejects(appendNoteEntry(owner, id, { ...first, content: "changed" }, version(note)), NoteConflictError);
    await assert.rejects(appendNoteEntry(String(new Types.ObjectId()), id, first, null), InterviewNotFoundError);
    assert.equal(await PrivateNote.countDocuments({ interviewId: id }), 1);
  });

  await t.test("unsafe clock leaves the draft and legacy baseline intact", async t => {
    const id = await room();
    const original = await createLegacy(id, "old");
    const input = draft();
    let state = "uncertain";
    t.mock.method(interviewClock, "check", () => ({ state }));
    for (state of ["uncertain", "unavailable", "expired"]) {
      await assert.rejects(appendNoteEntry(owner, id, input, version(original)),
        error => error instanceof NoteClockError && error.retryable);
    }
    assert.equal(input.content, "Observation");
    assert.equal((await getNote(owner, id))?.content, "old");
    assert.equal((await getNote(owner, id))?.__v, 0);
  });

  await t.test("ended migration retains legacy ID, text and dates during concurrent appends", async t => {
    t.mock.method(interviewClock, "check", () => assert.fail("ended notes have no timer"));
    const id = await room("ended");
    const original = await createLegacy(id, "  old\n🌱 ");
    original.content = "  edited\n🌱 ";
    const old = await original.save();
    const before = timelineEntries(old)[0]!;
    assert.equal(old.entries, undefined);
    const results = await Promise.allSettled(["one", "two"].map(text =>
      appendNoteEntry(owner, id, draft(text), version(old))));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    const note = await PrivateNote.findById(old._id).orFail();
    assert.equal(note.content, undefined);
    assert.equal(note.__v, old.__v + 1);
    const [legacy, added] = note.entries!;
    assert.ok(legacy!._id.equals(before._id));
    assert.equal(legacy!.content, old.content);
    assert.deepEqual(legacy!.createdAt, old.createdAt);
    assert.deepEqual(legacy!.updatedAt, old.updatedAt);
    assert.equal(legacy!.phase, "legacy");
    assert.equal(legacy!.remainingMs, null);
    assert.equal(added!.phase, "ended");
    assert.equal(added!.remainingMs, null);
    assert.equal((await getNote(owner, id))?.content, undefined);
    assert.equal((await PrivateNote.findById(old._id).orFail()).entries!.length, 2);
  });

  await t.test("aggregate limit includes legacy content and does not advance the revision on failure", async () => {
    const id = await room("ended");
    const max = "🌱".repeat(5000);
    let note = await createLegacy(id, max);
    for (let i = 1; i < 20; i++)
      note = (await appendNoteEntry(owner, id, draft(max), version(note))).note;
    await assert.rejects(appendNoteEntry(owner, id, draft("x"), version(note)), TimelineLimitError);
    assert.equal((await PrivateNote.findById(note._id).orFail()).__v, 19);
    const first = String(note.entries![0]!._id);
    const second = String(note.entries![1]!._id);
    note = await changeNoteEntry(owner, id, first, "", version(note));
    note = (await appendNoteEntry(owner, id, draft("x"), version(note))).note;
    await assert.rejects(changeNoteEntry(owner, id, first, max, version(note)), TimelineLimitError);
    assert.equal(String(note.entries![1]!._id), second);
  });
});
