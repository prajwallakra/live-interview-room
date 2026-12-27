import mongoose from "mongoose";
import type { Server } from "socket.io";
import Interview from "../../interview-management/models/interview.model.js";
import { finalizeInterview } from "../../interview-management/services/finalization.js";
import {
  InterviewConflictError,
  InterviewNotFoundError,
  type InterviewView,
} from "../../interview-management/services/interview.service.js";
import { endingState } from "../../live-collaboration/sockets/document.socket.js";
import { deadlineAt, interviewClock } from "../utils/deadline.js";

type Entry = {
  id: string;
  owner: string;
  deadline: number;
  timeout?: NodeJS.Timeout;
  retrying: boolean;
  checking?: Promise<void>;
  failures: number;
};

// One registry per existing Socket.IO server, independent of document eviction.
const registries = new WeakMap<Server, InterviewTimers>();

export function timersFor(io: Server) {
  let timers = registries.get(io);
  if (!timers) {
    timers = new InterviewTimers(io);
    registries.set(io, timers);
  }
  return timers;
}

class InterviewTimers {
  private readonly entries = new Map<string, Entry>();
  private readonly active = new Set<Promise<InterviewView>>();
  private interval?: NodeJS.Timeout;
  private scanning: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly io: Server) {}

  async start() {
    if (this.stopped || this.interval) return;
    mongoose.connection.on("connected", this.onConnected);
    this.interval = setInterval(this.reconcile, 60_000);
    this.interval.unref();
    await this.reconcile();
  }

  private onConnected = () => this.reconcile(true);

  private reconcile = (reconnected = false) => {
    if (this.stopped || mongoose.connection.readyState !== 1) return;
    this.scanning ??= this.recover(reconnected)
      .catch(() => console.error("Interview timer recovery failed. Will retry."))
      .finally(() => { this.scanning = undefined; });
    return this.scanning;
  };

  private async recover(reconnected: boolean) {
    await interviewClock.refresh();
    if (this.stopped || mongoose.connection.readyState !== 1) return;
    const live = await Interview.find({ status: "live", deletedAt: { $exists: false } })
      .select("_id interviewerId startedAt durationMinutes")
      .readConcern("majority")
      .lean();
    await Promise.all(live.map((row) =>
      this.register(row.interviewerId.toString(), {
        id: row._id.toString(),
        startedAt: row.startedAt,
        durationMinutes: row.durationMinutes,
      }, reconnected),
    ));
  }

  register(
    owner: string,
    room: { id: string; startedAt?: Date | undefined; durationMinutes: number },
    reconnected = false,
  ) {
    if (this.stopped) return;
    const existing = this.entries.get(room.id);
    // Keep the original timeout and backoff across scans and duplicate registrations.
    if (existing?.retrying && !reconnected) return existing.checking;
    if (existing) return this.check(existing);
    let deadline: number;
    try {
      deadline = deadlineAt(room.startedAt, room.durationMinutes);
    } catch {
      console.error("Invalid live interview timing metadata. Leaving room read-only.");
      return;
    }
    const entry = { id: room.id, owner, deadline, failures: 0, retrying: false };
    this.entries.set(room.id, entry);
    return this.check(entry);
  }

  private remove(id: string) {
    clearTimeout(this.entries.get(id)?.timeout);
    this.entries.delete(id);
  }

  private schedule(entry: Entry, delay: number, retrying = true) {
    if (this.stopped || this.entries.get(entry.id) !== entry) return;
    clearTimeout(entry.timeout);
    entry.retrying = retrying;
    entry.timeout = setTimeout(() => void this.check(entry), Math.max(1, Math.ceil(delay)));
    entry.timeout.unref();
  }

  private check(entry: Entry) {
    if (entry.checking) return entry.checking;
    clearTimeout(entry.timeout);
    entry.checking = this.evaluate(entry)
      .catch(() => {
        // Retain the deadline across snapshot, connection and transition failures.
        if (!entry.failures) console.warn("Interview expiration pending. Will retry.");
        this.schedule(entry, Math.min(30_000, 1000 * 2 ** entry.failures++));
      })
      .finally(() => { delete entry.checking; });
    return entry.checking;
  }

  private async evaluate(entry: Entry) {
    if (mongoose.connection.readyState !== 1) return this.schedule(entry, 1000);
    await interviewClock.refreshIfNeeded();
    if (this.stopped || this.entries.get(entry.id) !== entry) return;
    const clock = interviewClock.check(entry.deadline);
    if (clock.state === "unavailable") return this.schedule(entry, 1000);
    if (clock.state === "uncertain") return this.schedule(entry, 100);
    if (clock.state === "running") return this.schedule(entry, clock.remainingMs, false);
    if (clock.state !== "expired") return;
    try {
      await this.end(entry.owner, entry.id);
    } catch (error) {
      if (!(error instanceof InterviewConflictError || error instanceof InterviewNotFoundError))
        throw error;
      // A manual finalizer may still be saving and may itself fail.
      const current = await Interview.findById(entry.id)
        .select("status")
        .readConcern("majority")
        .lean();
      // A late manual commit can be visible here before its room is released.
      // Successful manual cleanup cancels this retry. An unresolved end needs it.
      if (current?.status === "live" || (current?.status === "ended" && endingState(this.io, entry.id)))
        return this.schedule(entry, 1000);
      this.remove(entry.id);
    }
  }

  // Both manual and automatic requests use the existing owner and revision guards.
  async end(owner: string, id: string) {
    if (this.stopped) throw new InterviewConflictError("Server stopping.");
    const task = finalizeInterview(this.io, owner, id);
    this.active.add(task);
    try {
      const ended = await task;
      this.remove(ended.id);
      return ended;
    } finally {
      this.active.delete(task);
    }
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.interval);
    mongoose.connection.off("connected", this.onConnected);
    const pending = [...this.entries.values()].map((entry) => {
      clearTimeout(entry.timeout);
      return entry.checking;
    });
    this.entries.clear();
    await Promise.allSettled([...pending, this.scanning, ...this.active]);
  }
}
