import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose, { Types } from "mongoose";
import { attachRooms } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import { transitionInterview } from "../../src/modules/interview-management/services/interview.service.js";
import { EndUnconfirmed } from "../../src/modules/interview-management/services/finalization.js";
import { timersFor } from "../../src/modules/interview-timer/services/timer.js";
import { interviewClock } from "../../src/modules/interview-timer/utils/deadline.js";
import { flushDocuments, openDocument } from "../../src/modules/live-collaboration/sockets/document.socket.js";

const port = process.env.TEST_MONGO_PORT;
// Keep database polling on real time when the scheduler is using mock timers.
const pollDelay = sleep;
async function eventually(condition: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await condition()) return;
    await pollDelay(25);
  }
  assert.fail("Expected timer condition was not reached");
}

test("independent live interview timers", {
  skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port",
  timeout: 30_000,
}, async (t) => {
  assert.match(port!, /^[0-9]{1,5}$/);
  const uri = "mongodb://127.0.0.1:" + port + "/timers_" + new Types.ObjectId();
  const connect = () => mongoose.connect(uri, { bufferCommands: false });
  await connect();
  const owner = new Types.ObjectId().toString();
  const create = (startedAt = new Date(0)) => Interview.create({
    interviewerId: owner, title: "Timer", problemStatement: "Queue",
    durationMinutes: 1, startedAt, status: "live",
    invitationTokenHash: randomBytes(32).toString("hex"), invitationExpiresAt: new Date(),
  });
  const ended = async (id: string) => (await Interview.findById(id).orFail()).status === "ended";
  let rooms = attachRooms(createServer());
  let timers = timersFor(rooms);
  async function restart() {
    await timers.stop();
    await rooms.close();
    await flushDocuments(rooms);
    rooms = attachRooms(createServer());
    timers = timersFor(rooms);
    await timers.start();
  }
  t.after(async () => {
    if (!mongoose.connection.readyState) await connect();
    await timers.stop();
    await rooms.close();
    await flushDocuments(rooms);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  await t.test("periodic scans preserve the original retry deadline, reconnect can retry early", async (t) => {
    const isolated = attachRooms(createServer());
    const registry = timersFor(isolated);
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
    t.after(async () => {
      await registry.stop();
      t.mock.timers.reset();
      await isolated.close();
      await flushDocuments(isolated);
    });
    await registry.start();
    t.mock.timers.tick(59_500);
    const item = await create();
    const session = await openDocument(isolated, item.id);
    await session.writer.flush();
    const flush = session.writer.flush.bind(session.writer);
    let attempts = 0;
    t.mock.method(session.writer, "flush", async () => {
      if (++attempts <= 2) throw new Error("Injected save failure");
      return flush();
    });
    await registry.register(owner, item);
    assert.equal(attempts, 1);

    const registrations = t.mock.method(registry, "register");
    t.mock.timers.tick(500); // periodic reconciliation, halfway through the first backoff
    await eventually(async () => registrations.mock.callCount() === 1);
    await registrations.mock.calls[0]?.result;
    t.mock.timers.tick(499);
    assert.equal(attempts, 1);
    t.mock.timers.tick(1);
    await eventually(async () => attempts === 2);
    assert.equal(await ended(item.id), false);

    // The second retry is two seconds away. Only the connection event should wake it.
    mongoose.connection.emit("connected");
    await eventually(() => ended(item.id));
    t.mock.timers.tick(2000);
    assert.equal(attempts, 3);
  });

  await t.test("startup expires overdue rooms without participants and restores future deadlines", async () => {
    const overdue = await create();
    const running = await create(new Date());
    await timers.start();
    assert.ok(await ended(overdue.id));
    assert.equal(await ended(running.id), false);
    const row = await Interview.findById(overdue.id).select("+snapshotRevision +codeSnapshot").orFail();
    assert.ok(row.endedAt && row.snapshotRevision && row.codeSnapshot?.length);
    const session = await openDocument(rooms, running.id);
    session.language = "Go";
    session.writer.changed();
    await restart();
    assert.equal(await ended(running.id), false);
    assert.equal((await openDocument(rooms, running.id)).deadline, running.startedAt!.getTime() + 60_000);
    await timers.stop();
    await Interview.updateOne({ _id: running.id }, { startedAt: new Date(0) });
    await restart();
    assert.ok(await ended(running.id));
    assert.equal((await Interview.findById(running.id).orFail()).programmingLanguage, "Go");
  });

  await t.test("one timeout, no early expiration, and one transition at the confirmed boundary", async (t) => {
    const item = await create();
    let state = "running";
    const checks = t.mock.method(interviewClock, "check", (deadline: number) => {
      assert.equal(deadline, 60_000);
      return { state, remainingMs: state === "running" ? 20 : 0, serverNow: 60_000 };
    });
    const writes = t.mock.method(Interview, "findOneAndUpdate");
    await Promise.all(Array.from({ length: 8 }, () => timers.register(owner, item)));
    assert.equal(checks.mock.callCount(), 1);
    for (state of ["uncertain", "unavailable"]) {
      const count = checks.mock.callCount();
      await eventually(async () => checks.mock.callCount() > count);
      assert.equal(writes.mock.callCount(), 0);
      assert.equal(await ended(item.id), false);
    }
    state = "expired";
    await eventually(() => ended(item.id));
    assert.equal(writes.mock.callCount(), 1);
  });

  await t.test("an active manual end can fail without losing automatic expiration", async (t) => {
    const item = await create();
    const session = await openDocument(rooms, item.id);
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const flush = session.writer.flush.bind(session.writer);
    let first = true;
    t.mock.method(session.writer, "flush", async () => {
      if (!first) return flush();
      first = false;
      await wait;
      throw new Error("Manual save interrupted");
    });
    const manual = timers.end(owner, item.id);
    try {
      await eventually(async () => session.ending === "saving");
      await timers.register(owner, item);
      assert.equal(await ended(item.id), false);
    } finally {
      release();
    }
    await assert.rejects(manual);
    await eventually(() => ended(item.id));
    assert.equal(session.writer.state, "saved");
  });

  await t.test("a late manual commit during the expiration conflict read still releases the room", async (t) => {
    const item = await create();
    const session = await openDocument(rooms, item.id);
    const revision = await session.writer.flush();
    const destroyed = t.mock.method(session.document, "destroy");
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const write = t.mock.method(Interview, "findOneAndUpdate", async () => {
      await wait;
      throw new mongoose.mongo.MongoNetworkError("Lost reply");
    });
    const manual = assert.rejects(timers.end(owner, item.id), EndUnconfirmed);
    await eventually(async () => write.mock.callCount() === 1);

    // The automatic attempt encounters the manual lock. The original write
    // commits after the manual request saw LIVE but before the conflict read.
    const find = Interview.findById.bind(Interview);
    const conflict = t.mock.method(Interview, "findById", (id: string) =>
      find(id).pre(async () => {
        release();
        await manual;
        write.mock.restore();
        await transitionInterview(owner, item.id, "end", revision);
      }),
    );
    await timers.register(owner, item);
    conflict.mock.restore();
    assert.ok(await ended(item.id));
    await eventually(async () => destroyed.mock.callCount() === 1);
  });

  await t.test("a failed final write retries without new edits and persists the last revision", async (t) => {
    const item = await create();
    const session = await openDocument(rooms, item.id);
    const initial = await session.writer.flush();
    session.language = "Rust";
    session.writer.changed();
    const destroy = t.mock.method(session.document, "destroy");
    const failure = t.mock.method(Interview, "updateOne", async () => { throw new Error("Offline"); });
    await timers.register(owner, item);
    failure.mock.restore();
    assert.equal(session.writer.state, "retrying");
    assert.equal(destroy.mock.callCount(), 0);
    assert.equal(await ended(item.id), false);
    await eventually(async () => destroy.mock.callCount() === 1);
    const saved = await Interview.findById(item.id).select("+snapshotRevision").orFail();
    assert.equal(saved.status, "ended");
    assert.equal(saved.snapshotRevision, initial + 1);
    assert.equal(saved.programmingLanguage, "Rust");
  });

  await t.test("connection recovery discovers an overdue room without an existing registration", async () => {
    const item = await create();
    await mongoose.disconnect();
    await connect();
    await eventually(() => ended(item.id));
  });

  await t.test("shutdown waits for active expiration and flushes pending work without ending future rooms", async (t) => {
    const overdue = await create();
    const future = await create(new Date());
    const active = await openDocument(rooms, overdue.id);
    const pending = await openDocument(rooms, future.id);
    await timers.register(owner, future);
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const flush = active.writer.flush.bind(active.writer);
    t.mock.method(active.writer, "flush", async () => { await wait; return flush(); });
    const expiration = timers.register(owner, overdue);
    await eventually(async () => active.ending === "saving");
    pending.language = "Go";
    pending.writer.changed();
    let stopped = false;
    const stopping = timers.stop().then(() => { stopped = true; });
    await sleep(20);
    assert.equal(stopped, false);
    release();
    await Promise.all([expiration, stopping]);
    await flushDocuments(rooms);
    assert.ok(await ended(overdue.id));
    const saved = await Interview.findById(future.id).orFail();
    assert.equal(saved.status, "live");
    assert.equal(saved.programmingLanguage, "Go");
    const ignored = await create();
    await timers.register(owner, ignored);
    assert.equal(await ended(ignored.id), false);
  });
});
