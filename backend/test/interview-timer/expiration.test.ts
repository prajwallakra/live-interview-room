import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { interviewClock, MongoClock } from "../../src/modules/interview-timer/utils/deadline.js";

test("activity shares refreshes and uses the cached clock between checks", async () => {
  let elapsed = 0;
  let requests = 0;
  const clock = new MongoClock(async () => {
    requests++;
    return new Date(elapsed);
  }, () => elapsed);
  assert.ok(await clock.refreshIfNeeded());
  for (elapsed = 1; elapsed < 60_000; elapsed += 100) {
    clock.refreshIfNeeded();
    assert.equal(clock.check(120_000).state, "running");
  }
  assert.equal(requests, 1);
  const first = clock.refreshIfNeeded();
  assert.equal(clock.refreshIfNeeded(), first);
  assert.ok(await first);
  assert.equal(requests, 2);
});

const port = process.env.TEST_MONGO_PORT;
test("Mongoose hello supplies server time and an in-flight awaitable hello can be aborted", {
  skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port",
  timeout: 10_000,
}, async (t) => {
  assert.match(port!, /^[0-9]{1,5}$/);
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/clock_test");
  t.after(() => mongoose.disconnect());
  const db = mongoose.connection.db!;
  assert.ok(await interviewClock.refresh());
  const { localTime, topologyVersion } = await db.command({ hello: 1 });
  assert.ok(localTime instanceof Date);
  assert.equal(interviewClock.check(localTime.getTime() + 60_000).state, "running");

  // Awaitable hello blocks until the topology changes. Restore its BSON int64 counter.
  topologyVersion.counter = mongoose.mongo.Long.fromNumber(topologyVersion.counter);
  const controller = new AbortController();
  const pending = db.command({ hello: 1, topologyVersion, maxAwaitTimeMS: 3000 },
    { signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), 100);
  try {
    await assert.rejects(pending, { name: "AbortError" });
  } finally {
    clearTimeout(timer);
  }
  assert.ok(await interviewClock.refresh());
});
