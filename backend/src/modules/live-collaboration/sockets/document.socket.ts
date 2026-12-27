import type { Server, Socket } from "socket.io";
import { z } from "zod";
import { loadDocument, saveDocument, SnapshotWriter } from "../services/snapshots.js";
import { supportsLanguage } from "../utils/starter-code.js";
import { LiveDocument, MAX_UPDATE } from "../services/document.js";

function bucket(burst: number, perSecond: number) {
  let tokens = burst;
  let last = Date.now();
  return () => {
    const now = Date.now();
    tokens = Math.min(burst, tokens + (Math.max(0, now - last) * perSecond) / 1000);
    last = now;
    if (tokens < 1) return false;
    tokens--;
    return true;
  };
}

function limits() {
  return { sync: bucket(12, 2), update: bucket(100, 40) };
}

type Session = {
  language: string;
  writer: SnapshotWriter;
  ending: boolean;
  idle?: NodeJS.Timeout;
  changeLanguage: ReturnType<typeof bucket>;
  document: LiveDocument;
  candidate: ReturnType<typeof limits>;
  interviewer: ReturnType<typeof limits>;
};

const sessions = new WeakMap<Server, Map<string, Session>>();

const opening = new WeakMap<Server, Map<string, Promise<Session>>>();
const draining = new WeakSet<Server>();

// Keep the room through short reconnects. A failed save owns its retry
// timer and must keep the document alive until a successful write.
function scheduleRelease(io: Server, id: string) {
  const session = sessions.get(io)?.get(id);
  if (!session || session.idle || io.sockets.adapter.rooms.has(id)) return;
  session.idle = setTimeout(() => {
    delete session.idle;
    if (session.ending || session.writer.state !== "saved" || io.sockets.adapter.rooms.has(id)) return;
    if (sessions.get(io)?.get(id) === session) closeDocument(io, id);
  }, 5 * 60_000);
  session.idle.unref();
}

export function setEnding(io: Server, id: string, ending: boolean) {
  const session = sessions.get(io)?.get(id);
  if (!session) throw new Error("Missing live interview");
  session.ending = ending;
  for (const peer of participants(io, id)) peer.emit("doc:ending", ending);
  if (!ending) scheduleRelease(io, id);
}

export async function openDocument(io: Server, id: string) {
  if (draining.has(io)) throw new Error("Server stopping");
  const rooms = sessions.get(io) ?? new Map<string, Session>();
  sessions.set(io, rooms);
  const ready = rooms.get(id);
  if (ready) {
    if (io.sockets.adapter.rooms.has(id)) {
      clearTimeout(ready.idle);
      delete ready.idle;
    }
    return ready;
  }
  const pending = opening.get(io) ?? new Map<string, Promise<Session>>();
  opening.set(io, pending);
  const loading = pending.get(id);
  if (loading) return loading;

  const task = loadDocument(id)
    .then(({ document, language, revision }) => {
      const writer = new SnapshotWriter(
        revision,
        async (snapshotRevision) => {
          // Capture both values synchronously before yielding to another edit.
          await saveDocument(id, {
            snapshotRevision,
            codeSnapshot: document.snapshot(),
            programmingLanguage: session.language,
          });
        },
        (state) => {
          for (const peer of participants(io, id)) peer.emit("doc:save", state);
          if (state === "saved") scheduleRelease(io, id);
        },
      );
      const session: Session = {
        document,
        language,
        writer,
        ending: false,
        changeLanguage: bucket(6, 1),
        candidate: limits(),
        interviewer: limits(),
      };
      rooms.set(id, session);
      if (!revision) writer.changed();
      scheduleRelease(io, id);
      return session;
    })
    .finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}

export function closeDocument(io: Server, id: string) {
  const rooms = sessions.get(io);
  const session = rooms?.get(id);
  if (!session) return;
  if (session.writer.state !== "saved") throw new Error("Document has pending writes");
  clearTimeout(session.idle);
  session.document.destroy();
  rooms?.delete(id);
}

export async function flushDocuments(io: Server) {
  draining.add(io);
  const pending = [...(opening.get(io)?.values() ?? [])];
  await Promise.allSettled(pending);
  const active = [...(sessions.get(io)?.values() ?? [])];
  const results = await Promise.allSettled(active.map((session) => session.writer.flush()));
  if (results.some((result) => result.status === "rejected")) throw new Error("Pending interview saves");
}

function authorized(socket: Socket, id: string) {
  const { role, live, until } = socket.data;
  return (
    socket.connected &&
    socket.rooms.has(id) &&
    socket.data.id === id &&
    live === true &&
    until > Date.now() &&
    (role === "candidate" || role === "interviewer")
  );
}

function participants(io: Server, id: string) {
  const members: Socket[] = [];
  for (const sid of io.sockets.adapter.rooms.get(id) ?? []) {
    const peer = io.sockets.sockets.get(sid);
    if (!peer || !authorized(peer, id)) continue;
    members.push(peer);
  }
  return members;
}

// Count identities across verified sockets, including secondary tabs.
export function publishWorkspace(io: Server, id: string) {
  const session = sessions.get(io)?.get(id);
  if (!session) return;
  const members = participants(io, id);
  const state = { language: session.language, interviewer: false, candidate: false };
  for (const peer of members) {
    if (peer.data.role === "candidate") state.candidate = true;
    else state.interviewer = true;
  }
  for (const member of members) {
    member.emit("workspace:state", state);
    member.emit("doc:save", session.writer.state);
  }
}

const languageChange = z.strictObject({ language: z.string().max(40).refine(supportsLanguage) });

export function attachDocument(socket: Socket) {
  const io = socket.nsp.server;
  const { id } = socket.data;
  socket.once("disconnect", () => {
    if (socket.data.live) publishWorkspace(io, id);
    scheduleRelease(io, id);
  });
  socket.on("workspace:language", (...args: unknown[]) => {
    const reply = args.pop();
    if (typeof reply !== "function") return;
    const session = sessions.get(io)?.get(id);
    if (
      !session ||
      session.ending ||
      draining.has(io) ||
      !authorized(socket, id) ||
      socket.data.role !== "interviewer"
    )
      return reply({ ok: false, error: "forbidden" });
    if (!session.changeLanguage()) return reply({ ok: false, error: "rate_limited" });
    const parsed = languageChange.safeParse(args[0]);
    if (args.length !== 1 || !parsed.success) return reply({ ok: false, error: "invalid_language" });
    if (session.language !== parsed.data.language) {
      session.language = parsed.data.language;
      session.writer.changed();
    }
    publishWorkspace(io, id);
    reply({ ok: true });
  });
  let synced = false;
  for (const action of ["sync", "update"] as const) {
    socket.on("doc:" + action, (...args: unknown[]) => {
      const reply = args.pop();
      if (typeof reply !== "function") return;
      const reject = (error: string) => reply({ ok: false, error });
      const session = sessions.get(io)?.get(id);
      if (
        !session ||
        session.ending ||
        draining.has(io) ||
        !authorized(socket, id) ||
        (action === "update" && !synced)
      )
        return reject("forbidden");
      const limit = socket.data.role === "candidate" ? session.candidate : session.interviewer;
      if (!limit[action]()) return reject("rate_limited");
      const key = action === "sync" ? "stateVector" : "update";
      const payload = args[0];
      if (
        args.length !== 1 ||
        !payload ||
        typeof payload !== "object" ||
        Object.keys(payload).length !== 1 ||
        !Object.hasOwn(payload, key)
      )
        return reject("invalid_payload");
      const bytes = (payload as Record<string, unknown>)[key];
      if (!(bytes instanceof Uint8Array) || !bytes.length) return reject("invalid_payload");
      if (bytes.length > (action === "sync" ? 8192 : MAX_UPDATE)) return reject("too_large");
      try {
        if (action === "sync") {
          const update = session.document.sync(bytes);
          synced = true;
          return reply({ ok: true, update });
        }
        const update = session.document.apply(bytes);
        if (update) {
          session.writer.changed();
          for (const peer of participants(io, id)) {
            if (peer !== socket) peer.emit("doc:update", { update });
          }
        }
        reply({ ok: true });
      } catch {
        reject("invalid_" + key);
      }
    });
  }
}
