import { countdownState, formatCountdown } from "../src/features/interview-timer/utils/countdown.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { remainingMs } from "../src/features/interview-timer/hooks/use-interview-timer.ts";
import { permitsEditing } from "../src/features/interview-timer/types/timer.types.ts";

const sample = {
  deadline: 100_000, serverNow: 60_000, receivedAt: 2000, phase: "running", readOnly: false,
};

test("elapsed monotonic time and corrected server samples replace missed ticks", () => {
  assert.equal(remainingMs(undefined, 0), null);
  assert.equal(remainingMs(sample, 2000), 40_000);
  assert.equal(remainingMs(sample, 32_123), 9877);
  const corrected = { ...sample, serverNow: 91_000, receivedAt: 32_123 };
  assert.equal(remainingMs(corrected, 32_123), 9000);
  assert.equal(remainingMs(corrected, 34_123), 7000);
  assert.equal(remainingMs({ ...corrected, serverNow: null }, 34_123), null);
});

test("display zero cannot end an interview or change server permissions", () => {
  assert.equal(remainingMs(sample, 50_000), 0);
  assert.equal(permitsEditing(sample), true);
  assert.equal(permitsEditing(), false);
  assert.equal(permitsEditing({ ...sample, readOnly: true }), false);
  for (const phase of ["uncertain", "unavailable", "expired", "finalizing"])
    assert.equal(permitsEditing({ ...sample, phase }), false);
});

test("countdown rounds up partial seconds and shows hours only when needed", () => {
  for (const [ms, value] of [
    [-1, "00:00"], [0, "00:00"], [1, "00:01"], [60_000, "01:00"],
    [65_001, "01:06"], [3_599_000, "59:59"], [3_600_000, "01:00:00"],
    [3_661_000, "01:01:01"], [28_800_000, "08:00:00"],
  ]) assert.equal(formatCountdown(ms), value);
});

test("inclusive warnings and short interviews respect server phases", () => {
  for (const [ms, state] of [
    [300_001, "running"], [300_000, "five"], [60_001, "five"],
    [60_000, "minute"], [1, "minute"], [0, "checking"],
  ]) assert.equal(countdownState("running", ms), state);
  assert.equal(countdownState("uncertain", 0), "checking");
  assert.equal(countdownState(undefined, null), "checking");
  assert.equal(countdownState("unavailable", null), "unavailable");
  assert.equal(countdownState("expired", 100), "expired");
  assert.equal(countdownState("finalizing", 180_000), "finalizing");
});
