import { performance } from "node:perf_hooks";
import mongoose from "mongoose";

const MAX_ROUND_TRIP_MS = 500;
const REQUEST_TIMEOUT_MS = 1_000;
const MAX_FORWARD_STEP_MS = 1_000;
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

async function readMongoTime(signal: AbortSignal): Promise<Date> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB unavailable");
  const result = await db.command({ hello: 1 }, { signal });
  return result.localTime;
}

type Reference = { received: number; earliest: number; latest: number };

export class MongoClock {
  private reference: Reference | undefined;
  private pending: Reference | undefined;
  private inFlight: Promise<boolean> | undefined;
  private lastTick = -Infinity;
  private nextRefresh = -Infinity;
  private confirmedThrough = -Infinity;

  constructor(
    private readonly readTime = readMongoTime,
    private readonly monotonic = () => performance.now(),
  ) {}

  private tick(): number {
    const now = this.monotonic();
    if (!Number.isFinite(now) || now < this.lastTick) return NaN;
    this.lastTick = now;
    return now;
  }

  // Refresh on room activity, with no background timer or per-edit database read.
  refreshIfNeeded() {
    if (this.inFlight) return this.inFlight;
    if (this.monotonic() >= this.nextRefresh) return this.refresh();
  }

  refresh(): Promise<boolean> {
    this.inFlight ??= this.sample().then((ok) => {
      this.nextRefresh = this.monotonic() + (ok ? MAX_AGE_MS / 2 : 1_000);
      return ok;
    }).finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  // Bound the wait even if the driver is slow to acknowledge cancellation.
  private async sample(): Promise<boolean> {
    const sent = this.tick();
    if (!Number.isFinite(sent)) return false;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("MongoDB clock request timed out"));
      }, REQUEST_TIMEOUT_MS);
    });
    let time: Date;
    try {
      time = await Promise.race([this.readTime(controller.signal), timeout]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
    const received = this.tick();
    const elapsed = received - sent;
    if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > MAX_ROUND_TRIP_MS) return false;
    if (!(time instanceof Date) || !Number.isFinite(time.getTime())) return false;

    // MongoDB sampled its clock somewhere within the round trip.
    const earliest = time.getTime();
    const latest = earliest + elapsed;
    const previous = this.reference;
    const pending = this.pending;
    if (previous && earliest > previous.latest + (received - previous.received) + MAX_FORWARD_STEP_MS) {
      // Require overlapping time ranges, allowing 1 ms for MongoDB Date precision.
      const age = pending ? received - pending.received : Infinity;
      const confirmed = pending && age < MAX_AGE_MS &&
        earliest <= pending.latest + age + 1 && latest >= pending.earliest + age - 1;
      if (!confirmed) {
        this.pending = { received, earliest, latest };
        return false;
      }
    }

    // Keep the trusted baseline for comparison even after a contradictory reading.
    if (latest < this.confirmedThrough) {
      this.pending = { received, earliest, latest };
      return false;
    }
    this.pending = undefined;
    this.reference = { received, earliest: Math.max(earliest, this.confirmedThrough), latest };
    return true;
  }

  // Only "running" permits edits. Only "expired" confirms the deadline has passed.
  check(deadline: number) {
    const sample = this.reference;
    if (!sample || this.pending || !Number.isSafeInteger(deadline))
      return { state: "unavailable" } as const;
    const age = this.tick() - sample.received;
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

export const interviewClock = new MongoClock();
