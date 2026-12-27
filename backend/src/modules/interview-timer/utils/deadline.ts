import { performance } from "node:perf_hooks";
import mongoose from "mongoose";

const MAX_ROUND_TRIP_MS = 500;
const MAX_AGE_MS = 120_000;

export function deadlineAt(startedAt: Date | undefined, durationMinutes: number): number {
  if (!(startedAt instanceof Date) || !Number.isFinite(startedAt.getTime()))
    throw new RangeError("Invalid interview start time");
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480)
    throw new RangeError("Invalid interview duration");

  const deadline = startedAt.getTime() + durationMinutes * 60_000;
  if (!Number.isFinite(new Date(deadline).getTime())) throw new RangeError("Invalid deadline");
  return deadline;
}

async function readMongoTime(): Promise<Date> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB unavailable");
  const result = await db.command({ hello: 1 });
  return result.localTime;
}

type Reference = { received: number; earliest: number; latest: number };

export class MongoClock {
  private reference: Reference | undefined;
  private confirmedThrough = -Infinity;

  constructor(
    private readonly readTime = readMongoTime,
    private readonly monotonic = () => performance.now(),
  ) {}

  // A failed refresh never renews the previous sample's lifetime.
  async refresh(): Promise<boolean> {
    const sent = this.monotonic();
    let time: Date;
    try {
      time = await this.readTime();
    } catch {
      return false;
    }
    const received = this.monotonic();
    const elapsed = received - sent;
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > MAX_ROUND_TRIP_MS) return false;
    if (!(time instanceof Date) || !Number.isFinite(time.getTime())) return false;

    // The server sampled its clock somewhere between sending and receiving.
    // Retain the previous lower bound so a refresh cannot reopen an expired deadline.
    const previous = this.reference;
    if (previous && sent < previous.received) return false;
    const earliest = Math.max(time.getTime(), this.confirmedThrough);
    const latest = time.getTime() + elapsed;
    if (latest < earliest) {
      this.reference = undefined;
      return false;
    }
    this.reference = { received, earliest, latest };
    return true;
  }

  // Only "running" permits edits. Only "expired" confirms the deadline has passed.
  check(deadline: number) {
    const sample = this.reference;
    if (!sample || !Number.isSafeInteger(deadline)) return { state: "unavailable" } as const;
    const age = this.monotonic() - sample.received;
    if (!Number.isFinite(age) || age < 0 || age >= MAX_AGE_MS)
      return { state: "unavailable" } as const;

    const earliest = sample.earliest + age;
    const latest = sample.latest + age;
    this.confirmedThrough = Math.max(this.confirmedThrough, earliest);
    const state = earliest >= deadline ? "expired" : latest >= deadline ? "uncertain" : "running";
    const serverNow = (earliest + latest) / 2;
    return { state, serverNow, remainingMs: Math.max(0, deadline - serverNow) } as const;
  }
}
