import assert from "node:assert/strict";
import test from "node:test";
import { deadlineAt, MongoClock } from "../../src/modules/interview-timer/utils/deadline.js";

const start = new Date("2026-01-01T23:59:00Z");
const epoch = start.getTime();
const deadline = deadlineAt(start, 1);

test("calculates absolute deadlines across midnight at both duration limits", () => {
  assert.equal(deadline, Date.parse("2026-01-02T00:00:00Z"));
  assert.equal(deadlineAt(start, 480), epoch + 28_800_000);
  assert.equal(start.getTime(), epoch);
});

test("rejects absent, invalid and overflowing timestamps and invalid durations", () => {
  for (const date of [undefined, new Date(NaN), new Date(8.64e15)])
    assert.throws(() => deadlineAt(date, 1), RangeError);
  for (const minutes of [0, -1, 1.5, 481, NaN, Infinity])
    assert.throws(() => deadlineAt(start, minutes), RangeError);
});

test("uses MongoDB time despite a different application clock and wall-clock jumps", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  let elapsed = 0;
  const clock = new MongoClock(async () => start, () => elapsed);
  assert.equal(await clock.refresh(), true);
  t.mock.timers.setTime(epoch + 86_400_000);
  elapsed = 59_999;
  assert.deepEqual(clock.check(deadline), {
    state: "running", serverNow: deadline - 1, remainingMs: 1,
  });
  t.mock.timers.setTime(0);
  elapsed++;
  assert.deepEqual(clock.check(deadline), {
    state: "expired", serverNow: deadline, remainingMs: 0,
  });
  elapsed++;
  assert.equal(clock.check(deadline).remainingMs, 0);
});

test("a round trip overlapping the deadline permits neither editing nor early expiration", async () => {
  let elapsed = 0;
  const clock = new MongoClock(async () => {
    elapsed += 100;
    return start;
  }, () => elapsed);
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).serverNow, epoch + 50);
  elapsed = 59_999;
  assert.equal(clock.check(deadline).state, "running");
  elapsed++;
  assert.equal(clock.check(deadline).state, "uncertain");
  elapsed += 100;
  assert.equal(clock.check(deadline).state, "expired");
});

test("missing, invalid, slow and backwards samples fail closed", async () => {
  let elapsed = 0;
  let time = new Date(NaN);
  let latency = 0;
  const clock = new MongoClock(async () => {
    elapsed += latency;
    return time;
  }, () => elapsed);
  assert.equal(clock.check(deadline).state, "unavailable");
  assert.equal(await clock.refresh(), false);
  time = start;
  for (latency of [501, -1]) {
    assert.equal(await clock.refresh(), false);
    assert.equal(clock.check(deadline).state, "unavailable");
  }
});

test("database failure cannot renew an aging reference and a fresh sample restores time", async () => {
  let elapsed = 0;
  let online = false;
  const clock = new MongoClock(async () => {
    if (!online) throw new Error("Offline");
    return new Date(epoch + elapsed);
  }, () => elapsed);
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).state, "unavailable");
  online = true;
  assert.ok(await clock.refresh());
  elapsed = 119_999;
  online = false;
  assert.equal(await clock.refresh(), false);
  const later = deadlineAt(start, 3);
  assert.equal(clock.check(later).state, "running");
  elapsed++;
  assert.equal(clock.check(later).state, "unavailable");
  online = true;
  assert.ok(await clock.refresh());
  assert.equal(clock.check(later).remainingMs, 60_000);
  assert.equal(clock.check(deadline).state, "expired");
});

test("a refresh corrects time without reopening a confirmed expiration", async () => {
  let time = start;
  const clock = new MongoClock(async () => time, () => 0);
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).state, "running");
  time = new Date(deadline);
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).state, "unavailable");
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).state, "expired");
  time = start;
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).state, "unavailable");
  time = new Date(deadline + 1);
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).state, "expired");
});

test("exactly 500 ms is accepted and invalid responses cannot extend its lifetime", async () => {
  let elapsed = 0;
  let time = start;
  const clock = new MongoClock(async () => {
    elapsed += 500;
    return time;
  }, () => elapsed);
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).serverNow, epoch + 250);
  time = new Date(NaN);
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).serverNow, epoch + 750);
  elapsed = 120_500;
  assert.equal(clock.check(deadline).state, "unavailable");
});

test("concurrent refreshes share a request and cannot confirm their own correction", async () => {
  let calls = 0;
  const clock = new MongoClock(async () => (++calls === 1 ? start : new Date(deadline)), () => 0);
  assert.ok(await clock.refresh());
  const first = clock.refresh();
  assert.equal(clock.refresh(), first);
  assert.equal(await first, false);
  assert.equal(calls, 2);
  assert.equal(clock.check(deadline).state, "unavailable");
  assert.ok(await clock.refresh());
  assert.equal(calls, 3);
});

test("a timed-out request is aborted and its late response cannot replace a newer one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish!: (time: Date) => void;
  let signal!: AbortSignal;
  const clock = new MongoClock(async (request) => {
    if (signal) return start;
    signal = request;
    return new Promise<Date>((resolve) => { finish = resolve; });
  }, () => 0);
  const slow = clock.refresh();
  t.mock.timers.tick(1_000);
  assert.equal(await slow, false);
  assert.ok(signal.aborted);
  assert.equal(clock.check(deadline).state, "unavailable");
  assert.ok(await clock.refresh());
  finish(new Date(deadline));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(clock.check(deadline).state, "running");
});

test("inconsistent forward jumps stay blocked until samples agree with elapsed time", async () => {
  let elapsed = 0;
  let offset = 0;
  const clock = new MongoClock(async () => new Date(epoch + elapsed + offset), () => elapsed);
  assert.ok(await clock.refresh());
  offset = 120_000;
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).state, "unavailable");
  offset = 90_000;
  assert.equal(await clock.refresh(), false);
  assert.equal(clock.check(deadline).state, "unavailable");
  elapsed += 3_000;
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).state, "expired");
});

test("a single forward outlier followed by normal time does not expire the interview", async () => {
  let time = start;
  const clock = new MongoClock(async () => time, () => 0);
  assert.ok(await clock.refresh());
  time = new Date(deadline);
  assert.equal(await clock.refresh(), false);
  time = start;
  assert.ok(await clock.refresh());
  assert.equal(clock.check(deadline).remainingMs, 60_000);
});

test("invalid deadlines and a monotonic rollback after a valid check fail closed", async () => {
  let elapsed = 0;
  const clock = new MongoClock(async () => start, () => elapsed);
  assert.ok(await clock.refresh());
  for (const invalid of [NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(clock.check(invalid).state, "unavailable");
  elapsed = 10;
  assert.equal(clock.check(deadline).state, "running");
  elapsed = 9;
  assert.equal(clock.check(deadline).state, "unavailable");
  assert.equal(await clock.refresh(), false);
});
