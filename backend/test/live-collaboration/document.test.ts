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
