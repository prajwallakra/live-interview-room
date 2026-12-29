import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { LiveDocument } from "../../src/modules/live-collaboration/services/document.js";
import { starterCode } from "../../src/modules/live-collaboration/utils/starter-code.js";

test("invalid frames, non-text content and missing dependencies cannot change live text", () => {
  const room = new LiveDocument("Python");
  const client = new Y.Doc();
  const other = new Y.Doc();
  try {
    const text = client.getText("code");
    Y.applyUpdate(client, room.sync(Y.encodeStateVector(client)));
    assert.equal(text.toString(), starterCode("Python"));
    const vector = Y.encodeStateVector(client);
    text.insert(0, "first");
    const first = Y.encodeStateAsUpdate(client, vector);
    const middle = Y.encodeStateVector(client);
    text.insert(5, "second");
    const second = Y.encodeStateAsUpdate(client, middle);
    const windows = new Y.Doc();
    windows.getText("code").insert(0, "a\r\nb");
    assert.throws(() => room.apply(Y.encodeStateAsUpdate(windows)), /plain code/);
    windows.destroy();
    other.getText("code").insertEmbed(0, { value: true });
    for (const bad of [
      first.slice(0, -1),
      Uint8Array.of(...first, 1),
      second,
      Y.encodeStateAsUpdate(other),
    ]) {
      assert.throws(() => room.apply(bad));
      assert.deepEqual(room.sync(vector), Uint8Array.of(0, 0));
    }
    assert.ok(room.apply(first));
    assert.ok(room.apply(second));
    assert.equal(room.apply(second), undefined);
    assert.deepEqual(room.sync(Y.encodeStateVector(client)), Uint8Array.of(0, 0));
  } finally {
    client.destroy();
    other.destroy();
    room.destroy();
  }
});

test("concurrent multiline edits, duplicate delivery and missing updates converge across snapshots", () => {
  const room = new LiveDocument("Python");
  const a = new Y.Doc();
  const b = new Y.Doc();
  const sync = (doc: Y.Doc) => Y.applyUpdate(doc, room.sync(Y.encodeStateVector(doc)));
  try {
    sync(a);
    sync(b);
    const first = a.getText("code");
    const second = b.getText("code");
    const base = Y.encodeStateVector(a);
    first.insert(0, "header\n");
    second.insert(second.length, "footer\n");
    const left = Y.encodeStateAsUpdate(a, base);
    const right = Y.encodeStateAsUpdate(b, base);
    assert.ok(room.apply(left));
    const intermediate = room.snapshot();
    assert.ok(room.apply(right));
    assert.equal(room.apply(left), undefined);
    sync(a);
    sync(b);
    assert.equal(first.toString(), "header\n" + starterCode("Python") + "footer\n");
    assert.equal(second.toString(), first.toString());

    // Leave b disconnected while a continues editing across a save.
    const updates: Uint8Array[] = [];
    a.on("update", (update: Uint8Array) => updates.push(update));
    for (let i = 0; i < 180; i++) first.insert(first.length, String(i % 10));
    first.delete(0, 7);
    while (updates.length) assert.ok(room.apply(Y.mergeUpdates(updates.splice(0, 32))));
    sync(b);
    const saved = new LiveDocument("Python", room.snapshot());
    const earlier = new LiveDocument("Python", intermediate);
    assert.equal(earlier.code(), "header\n" + starterCode("Python"));
    assert.equal(saved.code(), first.toString());
    assert.equal(second.toString(), saved.code());
    saved.destroy();
    earlier.destroy();
  } finally {
    a.destroy();
    b.destroy();
    room.destroy();
  }
});
