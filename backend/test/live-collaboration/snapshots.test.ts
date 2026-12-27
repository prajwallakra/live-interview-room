import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import * as Y from "yjs";
import { LiveDocument, MAX_STATE } from "../../src/modules/live-collaboration/services/document.js";
import { SnapshotWriter } from "../../src/modules/live-collaboration/services/snapshots.js";

test("debounce coalesces edits and continuous typing hits the five-second deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const writes: number[] = [];
  const writer = new SnapshotWriter(
    7,
    async (revision) => {
      writes.push(revision);
    },
    () => {},
  );
  writer.changed();
  t.mock.timers.tick(500);
  writer.changed();
  t.mock.timers.tick(749);
  assert.equal(writes.length, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(writes, [9]);
  assert.equal(writer.state, "saved");
  for (let n = 0; n < 10; n++) {
    writer.changed();
    assert.deepEqual(writes, [9]);
    t.mock.timers.tick(500);
  }
  await settle();
  assert.deepEqual(writes, [9, 19]);
});

test("overlapping flushes wait for the in-flight save and the last accepted edit", async () => {
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: number[] = [];
  const writer = new SnapshotWriter(
    0,
    async (rev) => {
      writes.push(rev);
      if (rev === 1) await pause;
    },
    () => {},
  );
  writer.changed();
  const first = writer.flush();
  writer.changed();
  writer.changed();
  const last = writer.flush();
  assert.deepEqual(writes, [1]);
  assert.equal(writer.state, "pending");
  release();
  assert.deepEqual(await Promise.all([first, last]), [3, 3]);
  assert.deepEqual(writes, [1, 3]);
  assert.equal(writer.state, "saved");
});

test("failed writes stay dirty and retry without another edit", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const states: string[] = [];
  let attempts = 0;
  const writer = new SnapshotWriter(
    1,
    async (revision) => {
      assert.equal(revision, 2);
      if (++attempts === 1) throw new Error("Temporary outage");
    },
    (state) => states.push(state),
  );
  writer.changed();
  t.mock.timers.tick(750);
  await settle();
  assert.equal(writer.state, "retrying");
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(states, ["pending", "retrying", "saved"]);
  assert.equal(attempts, 2);
});

test("full state with deletions survives recovery while malformed snapshots fail closed", () => {
  const source = new Y.Doc();
  const text = source.getText("code");
  text.insert(0, "abcdef");
  text.delete(2, 2);
  text.insert(0, "function ");
  const state = Y.encodeStateAsUpdate(source);
  const restored = new LiveDocument("Python", state);
  assert.deepEqual(new Uint8Array(restored.snapshot()), state);
  restored.destroy();
  const other = new Y.Doc();
  other.getText("private").insert(0, "x");
  for (const bytes of [
    new Uint8Array(),
    new Uint8Array(MAX_STATE + 1),
    state.slice(0, -1),
    Uint8Array.of(...state, 1),
    Y.encodeStateAsUpdate(other),
  ])
    assert.throws(() => new LiveDocument("Go", bytes));
  source.destroy();
  other.destroy();
});

test("Yjs undo history can compact on recovery without losing subsequent changes", () => {
  const source = new Y.Doc();
  const text = source.getText("code");
  const undo = new Y.UndoManager(text);
  text.insert(0, "removed");
  undo.undo();
  text.insert(0, "kept");
  const restored = new LiveDocument("Go", Y.encodeStateAsUpdate(source));
  const client = new Y.Doc();
  Y.applyUpdate(client, restored.snapshot());
  assert.equal(client.getText("code").toString(), "kept");
  assert.deepEqual(Y.encodeStateVector(source), Y.encodeStateVector(client));
  undo.destroy();
  client.destroy();
  restored.destroy();
  source.destroy();
});
