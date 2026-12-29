import assert from "node:assert/strict";
import test from "node:test";
import { timeline, position, notePosition, playbackLimit } from "../src/features/session-replay/utils/playback.ts";

test("reconstructs code, same-time changes, language and empty text when seeking both ways", () => {
  const at = timeline({ initialCode: "😀xyz", initialLanguage: "Go", events: [
    { elapsedMs: 1, type: "edit", operations: [{ retain: 2 }, { delete: 2 }, { insert: "é" }] },
    { elapsedMs: 1, type: "language", language: "Java" },
    { elapsedMs: 2, type: "edit", operations: [{ delete: 4 }] },
  ] });
  assert.deepEqual(at(1), { code: "😀éz", language: "Java", index: 2 });
  assert.equal(at(2).code, "");
  assert.equal(at(0).language, "Go");
  assert.equal(at(0).code, "😀xyz");
  assert.equal(at(1).code, "😀éz");
});

test("seeks across checkpoints, preserves idle intervals and supports empty recordings", () => {
  const at = timeline({ initialCode: "", initialLanguage: "Go", events: Array.from({ length: 1000 }, (_, i) =>
    ({ elapsedMs: i + 1, type: "edit", operations: [{ insert: "x" }] })) });
  for (const ms of [900, 250, 999, 10, 0, 1000]) assert.equal(at(ms).code.length, ms);
  assert.equal(at(10000).code.length, 1000);
  assert.equal(timeline({ initialCode: "", initialLanguage: "Go", events: [] })(0).code, "");
});

test("speed changes anchor to elapsed time and seeks are bounded", () => {
  for (const rate of [1, 2, 4]) assert.equal(position(100, 50, rate, 1000), 100 + 50 * rate);
  assert.equal(position(0, -10000, 1, 5000), 0);
  assert.equal(position(4000, 500, 4, 5000), 5000);
});

test("note positions use scheduled duration and stay within recorded coverage", () => {
  const scheduled = 30 * 60_000;
  const data = { durationMs: 60_000, events: [{ elapsedMs: 42_000 }] };
  const full = playbackLimit({ ...data, status: "complete" });
  const partial = playbackLimit({ ...data, status: "partial" });
  assert.equal(notePosition(scheduled, scheduled, full), 0);
  assert.equal(notePosition(scheduled, scheduled - full, full), full);
  assert.equal(notePosition(scheduled, scheduled - 42_000, partial), 42_000);
  assert.equal(notePosition(scheduled, scheduled - 42_001, partial), null);
  for (const bad of [-1, scheduled + 1, scheduled - 60_001, null, NaN, Infinity])
    assert.equal(notePosition(scheduled, bad, full), null);
});
