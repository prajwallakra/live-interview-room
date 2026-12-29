import { permitsEditing, type TimerSync } from "@/features/interview-timer/types/timer.types";
import type { Socket } from "socket.io-client";
import { updateQueue } from "./update-queue";
import * as Y from "yjs";

export type SyncState = "connecting" | "ready" | "paused" | "rejected" | "ending" | "failed";
const remote = Symbol("remote");

export function bindDocument(socket: Socket, doc: Y.Doc, status: (state: SyncState) => void) {
  const connection = socket.id;
  let active = true;
  let ready = false;
  let lastState: SyncState = "connecting";
  function report(state: SyncState) {
    if (lastState === state) return;
    lastState = state;
    status(state);
  }
  const current = () => active && socket.connected && socket.id === connection;
  function fail() {
    if (!active) return;
    active = false;
    queue.stop();
    report("failed");
  }
  function receive({ update }: { update: ArrayBuffer | Uint8Array }) {
    if (!current() || !ready) return;
    try {
      Y.applyUpdate(doc, new Uint8Array(update), remote);
    } catch {
      fail();
    }
  }
  const queue = updateQueue((update, done) => {
    if (!current()) return;
    socket
      .timeout(10000)
      .emit("doc:update", { update }, (error: Error | null, result: { ok: boolean; error?: string }) => {
        if (!current()) return;
        if (!error && !result?.ok && result?.error === "forbidden") {
          // An optimistic edit lost a race with a freeze. Its Yjs IDs must never
          // become dependencies of a later edit. Rebind to the server copy.
          active = false;
          queue.stop();
          report("rejected");
        } else if (!error && result?.error === "rate_limited") done("limited");
        else done(!error && result?.ok ? "accepted" : "failed");
      });
  }, fail);
  function send(update: Uint8Array, origin: unknown) {
    if (origin !== remote && current() && ready) queue.push(update);
  }
  function ending(frozen: boolean) {
    if (current() && ready && frozen) report("ending");
  }
  function timer(sync: TimerSync) {
    if (!current() || !ready) return;
    report(permitsEditing(sync) ? "ready" : sync.phase === "finalizing" ? "ending" : "paused");
  }
  socket.on("timer:sync", timer);
  socket.on("doc:ending", ending);
  socket.on("doc:update", receive);
  doc.on("update", send);
  // The server serializes sync replies and later updates on this same connection.
  // Changes arriving before the reply was generated are included in the reply.
  if (current()) {
    socket
      .timeout(10000)
      .emit(
        "doc:sync",
        { stateVector: Y.encodeStateVector(doc) },
        (error: Error | null, result: { ok: boolean; update: ArrayBuffer; readOnly: boolean }) => {
          if (!current()) return;
          if (error || !result?.ok) return fail();
          ready = true;
          receive(result);
          if (active) report(result.readOnly === false ? "ready" : "paused");
        },
      );
  } else fail();
  return () => {
    active = false;
    queue.stop();
    doc.off("update", send);
    socket.off("doc:update", receive);
    socket.off("timer:sync", timer);
    socket.off("doc:ending", ending);
  };
}
