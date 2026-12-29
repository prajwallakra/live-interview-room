import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { updateQueue } from "../src/features/live-collaboration/services/update-queue.ts";

test("rapid edits preserve causal order across rate limiting and duplicate delivery", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const source = new Y.Doc();
  const peer = new Y.Doc();
  const packets = [];
  const queue = updateQueue((update, ack) => packets.push({ update, ack }), assert.fail);
  source.on("update", queue.push);
  const text = source.getText("code");
  for (let i = 0; i < 180; i++) text.insert(text.length, i + "\n");
  text.delete(0, 2);
  assert.equal(packets.length, 1);
  const first = packets.shift();
  first.ack("limited");
  t.mock.timers.tick(99);
  assert.equal(packets.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(packets[0].update, first.update);
  let sent = 0;
  while (packets.length) {
    assert.equal(packets.length, 1);
    const { update, ack } = packets.shift();
    Y.applyUpdate(peer, update);
    Y.applyUpdate(peer, update);
    sent++;
    ack("accepted");
  }
  assert.ok(sent < 10);
  assert.equal(peer.getText("code").toString(), text.toString());
  assert.deepEqual(Y.encodeStateVector(peer), Y.encodeStateVector(source));
  queue.stop();
  source.destroy();
  peer.destroy();
});

test("unbinding cancels a throttled packet and dependent edits", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const send = t.mock.fn((_, ack) => ack("limited"));
  const queue = updateQueue(send, assert.fail);
  queue.push(Uint8Array.of(0, 0));
  queue.push(Uint8Array.of(0, 0));
  queue.stop();
  t.mock.timers.tick(500);
  assert.equal(send.mock.callCount(), 1);
});
