import type { Socket } from "socket.io-client";
import * as Y from "yjs";

export type SyncState = "connecting" | "ready" | "ending" | "failed";
const remote = Symbol("remote");

export function bindDocument(socket: Socket, doc: Y.Doc, status: (state: SyncState) => void) {
  const connection = socket.id;
  let active = true;
  let ready = false;
  const current = () => active && socket.connected && socket.id === connection;
  function fail() {
    if (!active) return;
    active = false;
    status("failed");
  }
  function receive({ update }: { update: ArrayBuffer | Uint8Array }) {
    if (!current() || !ready) return;
    try {
      Y.applyUpdate(doc, new Uint8Array(update), remote);
    } catch {
      fail();
    }
  }
  function send(update: Uint8Array, origin: unknown) {
    if (origin === remote || !current() || !ready) return;
    if (update.byteLength > 65536) return fail();
    socket
      .timeout(10000)
      .emit("doc:update", { update }, (error: Error | null, result: { ok: boolean }) => {
        if (current() && (error || !result?.ok)) fail();
      });
  }
  function ending(frozen: boolean) {
    if (current() && ready) status(frozen ? "ending" : "ready");
  }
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
        (error: Error | null, result: { ok: boolean; update: ArrayBuffer }) => {
          if (!current()) return;
          if (error || !result?.ok) return fail();
          ready = true;
          receive(result);
          if (active) status("ready");
        },
      );
  } else fail();
  return () => {
    active = false;
    doc.off("update", send);
    socket.off("doc:update", receive);
    socket.off("doc:ending", ending);
  };
}
