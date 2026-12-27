import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { connectWithRetry, shutdownServer } from "../../src/server.js";
import { attachRooms } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import { timersFor } from "../../src/modules/interview-timer/services/timer.js";

test("startup succeeds after a transient failure and stops retrying", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const connecting = connectWithRetry(async () => {
    if (++calls === 1) throw new Error("offline");
  });
  await settle();
  t.mock.timers.tick(999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await connecting;
  t.mock.timers.tick(30_000);
  assert.equal(calls, 2);
});

test("startup exhausts three attempts after one and two second backoffs", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const failure = assert.rejects(connectWithRetry(async () => {
    calls++;
    throw new Error("offline");
  }), /offline/);
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  t.mock.timers.tick(1999);
  assert.equal(calls, 2);
  t.mock.timers.tick(1);
  await failure;
  assert.equal(calls, 3);
});

test("a stalled finalizer cannot consume the snapshot budget", async (t) => {
  const rooms = attachRooms(createServer());
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  t.mock.method(timersFor(rooms), "stop", () => pending);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = t.mock.fn(async () => {});
  const shutdown = shutdownServer(rooms, flush);
  t.mock.timers.tick(7999);
  await settle();
  assert.equal(flush.mock.callCount(), 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(flush.mock.callCount(), 1);
  release();
  await shutdown;
});

test("pending writes retry, finish within budget and disarm the exit deadline", async (t) => {
  const rooms = attachRooms(createServer());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const exit = t.mock.method(process, "exit", () => { throw new Error("unexpected exit"); });
  let attempts = 0;
  const shutdown = shutdownServer(rooms, async () => {
    if (++attempts === 1) throw new Error("retry");
  });
  await settle();
  assert.equal(attempts, 1);
  t.mock.timers.tick(1000);
  await shutdown;
  t.mock.timers.tick(30_000);
  assert.equal(attempts, 2);
  assert.equal(exit.mock.callCount(), 0);
});

test("unconfirmed writes at the overall deadline report possible data loss and exit nonzero", async (t) => {
  const rooms = attachRooms(createServer());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const error = t.mock.method(console, "error", () => {});
  const exit = t.mock.method(process, "exit", () => { throw new Error("forced exit"); });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const shutdown = shutdownServer(rooms, () => pending);
  await settle();
  t.mock.timers.tick(19_999);
  assert.equal(exit.mock.callCount(), 0);
  assert.throws(() => t.mock.timers.tick(1), /forced exit/);
  assert.equal(exit.mock.calls[0]?.arguments[0], 1);
  assert.match(error.mock.calls[0]?.arguments[0], /unsaved/);
  release();
  await shutdown;
});
