import test from "node:test";
import assert from "node:assert/strict";
import { Recording, decodeRecording, MAX_REPLAY } from "../../src/modules/session-replay/services/recording.js";
import { SnapshotWriter } from "../../src/modules/live-collaboration/services/snapshots.js";
import { LiveDocument } from "../../src/modules/live-collaboration/services/document.js";
import * as Y from "yjs";

test("accepted transactions alone enter replay, including empty code, Unicode and both roles", () => {
  const doc = new LiveDocument("Go", undefined, "");
  const recording = Recording.start(doc.code(), "Go");
  const client = new Y.Doc();
  const text = client.getText("code");
  text.insert(0, "😀 queue");
  const bytes = Y.encodeStateAsUpdate(client);
  function accept(allowed: boolean) {
    if (doc.apply(bytes, () => allowed)) recording.edit(doc.code(), "candidate", 50);
  }
  accept(false);
  assert.equal(doc.code(), "");
  accept(true);
  accept(true);
  doc.sync(Y.encodeStateVector(client));
  recording.edit("😁 queue", "interviewer", 49);
  recording.changeLanguage("Rust", 51);
  const { history, code, mode } = decodeRecording(recording.frame(7, "😁 queue", "Rust"), 7);
  assert.equal(history.initialCode, "");
  assert.deepEqual(history.events.map(e => [e.sequence, e.actor, e.elapsedMs]), [
    [1, "candidate", 50], [2, "interviewer", 50], [3, "interviewer", 51],
  ]);
  assert.equal(code, "😁 queue");
  assert.equal(mode, "Rust");
  const recovered = Recording.restore(recording.frame(7, code, mode), 7, code, mode);
  recovered.edit("", "candidate", 60);
  const final = decodeRecording(recovered.frame(8, "", mode), 8);
  assert.equal(final.code, "");
  assert.equal(final.history.events.at(-1)?.sequence, 4);
  assert.throws(() => decodeRecording(recording.frame(7, code, mode), 6));
  assert.throws(() => decodeRecording(Buffer.from("invalid"), 1));
  doc.destroy();
  client.destroy();
});

test("immutable frames isolate concurrent edits and retry the identical prefix", async () => {
  const recording = Recording.start("", "Go");
  const gate = Promise.withResolvers<void>();
  const frames: Buffer[] = [];
  let code = "a";
  const writer = new SnapshotWriter(0, async rev => {
    frames.push(recording.frame(rev, code, "Go"));
    if (rev === 1) await gate.promise;
    if (frames.length === 2) throw Error("lost acknowledgment");
  }, () => {});
  recording.edit(code, "candidate", 1);
  writer.changed();
  const save = writer.flush();
  code = "ab";
  recording.edit(code, "interviewer", 2);
  writer.changed();
  gate.resolve();
  await assert.rejects(save);
  await writer.flush();
  assert.equal(decodeRecording(frames[0]!, 1).code, "a");
  assert.deepEqual(frames[1], frames[2]);
  assert.equal(decodeRecording(frames[2]!, 2).history.events.length, 2);
});

test("2 MiB cap preserves a valid prefix across restart without accepting further events", () => {
  const recording = Recording.start("", "Go");
  let code = "";
  for (let i = 0; i < 50; i++) {
    code = String(i % 10).repeat(100_000);
    recording.edit(code, "candidate", i);
  }
  const frame = recording.frame(51, code, "Go");
  assert.ok(frame.length <= MAX_REPLAY);
  const prefix = decodeRecording(frame, 51);
  assert.ok(prefix.history.partial);
  assert.ok(prefix.history.events.length > 0 && prefix.history.events.length < 50);
  const recovered = Recording.restore(frame, 51, code, "Go");
  recovered.changeLanguage("Java", 60);
  assert.deepEqual(decodeRecording(recovered.frame(52, code, "Java"), 52).history.events, prefix.history.events);
});
