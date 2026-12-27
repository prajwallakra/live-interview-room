import type { Server as HttpServer } from "node:http";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { z } from "zod";
import { getJwtSecret } from "../../../shared/config/jwt.js";
import Interview from "../../interview-management/models/interview.model.js";
import { hashToken } from "../../../shared/utils/token.js";

const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const credentials = z.union([
  z.strictObject({ interviewId: id, guestToken: secret }),
  z.strictObject({ interviewId: id, accessToken: z.string().max(8192) }),
]);

export async function authorizeRoom(auth: unknown) {
  const input = credentials.parse(auth);
  const filter = { _id: input.interviewId, status: "scheduled" } as const;
  if ("guestToken" in input) {
    const room = await Interview.findOne({
      ...filter,
      guestHash: hashToken(input.guestToken),
      consumedAt: { $exists: true },
      guestExpiresAt: { $gt: new Date() },
    }).select("guestExpiresAt");
    if (!room?.guestExpiresAt) throw new Error("Access denied");
    return { id: input.interviewId, role: "candidate", until: room.guestExpiresAt.getTime() };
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
      await socket.join(id);
      // Cancellation may have occurred between handshake validation and joining.
      const room = await Interview.findOne({ _id: id, status: "scheduled" })
        .select("title candidateName durationMinutes")
        .lean();
      if (!room || !socket.connected || until <= Date.now()) {
        socket.disconnect(true);
        return;
      }
      const timer = setTimeout(() => socket.disconnect(true), until - Date.now());
      socket.once("disconnect", () => clearTimeout(timer));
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
