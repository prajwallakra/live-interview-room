import {
  attachDocument,
  publishWorkspace,
  openDocument,
  closeDocument,
} from "../../live-collaboration/sockets/document.socket.js";
import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import type { InterviewView } from "../../interview-management/services/interview.service.js";
import { Server } from "socket.io";
import { z } from "zod";
import { getJwtSecret } from "../../../shared/config/jwt.js";
import Interview, { type InterviewStatus } from "../../interview-management/models/interview.model.js";
import { hashToken } from "../../../shared/utils/token.js";

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const credentials = z.union([
  z.strictObject({ interviewId: id, guestToken: secret }),
  z.strictObject({ interviewId: id, accessToken: z.string().max(8192) }),
]);

export async function authorizeRoom(auth: unknown) {
  const input = credentials.parse(auth);
  const allowed: InterviewStatus[] = ["scheduled", "live"];
  const filter = { _id: input.interviewId, status: { $in: allowed } };
  if ("guestToken" in input) {
    const guestHash = hashToken(input.guestToken);
    const room = await Interview.findOne({
      ...filter,
      guestHash,
      consumedAt: { $exists: true },
      guestExpiresAt: { $gt: new Date() },
    }).select("guestExpiresAt");
    if (!room?.guestExpiresAt) throw new Error("Access denied");
    return { id: input.interviewId, role: "candidate", guestHash, until: room.guestExpiresAt.getTime() };
  }
  const claims = jwt.verify(input.accessToken, getJwtSecret(), { algorithms: ["HS256"] });
  if (
    typeof claims === "string" ||
    !claims.exp ||
    typeof claims.sub !== "string" ||
    !id.safeParse(claims.sub).success ||
    !(await Interview.exists({ ...filter, interviewerId: claims.sub }))
  )
    throw new Error("Access denied");
  return { id: input.interviewId, role: "interviewer", until: claims.exp * 1000 };
}

type PublicRoom = Pick<
  InterviewView,
  | "title"
  | "candidateName"
  | "durationMinutes"
  | "problemStatement"
  | "programmingLanguage"
  | "startedAt"
>;

function liveSnapshot(id: string, role: string, room: PublicRoom) {
  return {
    interviewId: id,
    role,
    title: room.title,
    candidateName: room.candidateName ?? null,
    durationMinutes: room.durationMinutes,
    status: "LIVE",
    connectionState: "connected",
    startedAt: room.startedAt,
    programmingLanguage: room.programmingLanguage,
    problemStatement: room.problemStatement ?? "",
  };
}

// Scope disconnection to the revoked admission, including all of its tabs.
// A later admission must survive even if this notification runs late.
export function notifyAdmission(io: Server, id: string, candidateName: string | null, revokedHash?: string) {
  for (const sid of io.sockets.adapter.rooms.get(id) ?? []) {
    const peer = io.sockets.sockets.get(sid);
    if (!peer || peer.data.id !== id) continue;
    if (revokedHash && peer.data.role === "candidate" && peer.data.guestHash === revokedHash)
      peer.disconnect(true);
    else if (peer.data.role === "interviewer" && !peer.data.live)
      peer.emit("room:admitted", { candidateName });
  }
}

// One local server. Only deliver live content to still-authorized room members.
export async function notifyLifecycle(io: Server, interview: InterviewView) {
  const { id } = interview;
  if (interview.status === "ENDED") {
    try {
      io.to(id).emit("interview:ended", { interviewId: id, status: "ENDED", endedAt: interview.endedAt });
    } catch {
      console.warn("Interview ended but the room notification failed.");
    }
    try {
      closeDocument(io, id);
    } finally {
      io.in(id).disconnectSockets(true);
    }
    return;
  }
  if (interview.status !== "LIVE") return;
  // A pre-rotation handshake may still be completing as the new candidate starts.
  const admission = await Interview.findOne({ _id: id, status: "live" }).select("status +guestHash").lean();
  if (!admission?.guestHash) return;
  const { language: programmingLanguage } = await openDocument(io, id);
  for (const socketId of io.of("/").adapter.rooms.get(id) ?? []) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket || socket.data.id !== id || socket.data.until <= Date.now()) continue;
    if (socket.data.role === "candidate" && socket.data.guestHash !== admission.guestHash) {
      socket.disconnect(true);
      continue;
    }
    socket.data.live = true;
    socket.emit(
      "interview:started",
      liveSnapshot(id, socket.data.role, { ...interview, programmingLanguage }),
    );
  }
  publishWorkspace(io, id);
}

export function attachRooms(server: HttpServer) {
  const io = new Server(server, {
    cors: { origin: process.env.CLIENT_URL || "http://localhost:3000" },
  });
  io.use(async (socket, next) => {
    try {
      socket.data = await authorizeRoom(socket.handshake.auth);
      next();
    } catch {
      next(new Error("Room access denied."));
    }
  });
  io.on("connection", async (socket) => {
    const { id, role, until } = socket.data;
    try {
      attachDocument(socket);
      await socket.join(id);
      // Rotation or cancellation may have occurred after handshake validation.
      const room = await Interview.findOne({
        _id: id,
        status: { $in: ["scheduled", "live"] },
        ...(role === "candidate" && { guestHash: socket.data.guestHash }),
      })
        .select(
          "title candidateName durationMinutes status startedAt problemStatement programmingLanguage",
        )
        .lean();
      if (!room || !socket.connected || until <= Date.now()) {
        socket.disconnect(true);
        return;
      }
      const timer = setTimeout(() => socket.disconnect(true), until - Date.now());
      socket.once("disconnect", () => clearTimeout(timer));
      // A start event may have overtaken the post-join database read.
      if (room.status === "live") {
        const { language: programmingLanguage } = await openDocument(io, id);
        if (!socket.connected || until <= Date.now()) {
          socket.disconnect(true);
          return;
        }
        socket.data.live = true;
        socket.emit("room:joined", liveSnapshot(id, role, { ...room, programmingLanguage }));
        publishWorkspace(io, id);
        return;
      }
      if (socket.data.live) return;
      socket.emit("room:joined", {
        interviewId: id,
        role,
        title: room.title,
        candidateName: room.candidateName ?? null,
        durationMinutes: room.durationMinutes,
        status: "NOT_STARTED",
        connectionState: "connected",
      });
    } catch {
      socket.disconnect(true);
    }
  });
  return io;
}
