import "dotenv/config";
import mongoose from "mongoose";
import type { Server } from "socket.io";
import { timersFor } from "./modules/interview-timer/services/timer.js";
import { flushDocuments } from "./modules/live-collaboration/sockets/document.socket.js";

import cors from "cors";
import express from "express";
import { createServer } from "node:http";

import { connectDB } from "./shared/database/database.js";
import authRoutes from "./modules/authentication/routes/auth.routes.js";
import healthRoutes from "./shared/routes/health.routes.js";
import { noteBodyError } from "./modules/private-notes/controllers/private-note.controller.js";
import interviewRoutes from "./modules/interview-management/routes/interview.routes.js";
import { attachRooms } from "./modules/candidate-joining/sockets/room.socket.js";
import admissionRoutes from "./modules/candidate-joining/routes/admission.routes.js";

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
  }),
);

app.use(express.json());
app.use("/api/interviews/:id/notes", noteBodyError);

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/invites", admissionRoutes);

const httpServer = createServer(app);
app.locals.rooms = attachRooms(httpServer);
const timers = timersFor(app.locals.rooms);

const PORT = Number(process.env.PORT) || 5000;

const STARTUP_ATTEMPTS = 3;
const SHUTDOWN_MS = 20_000;
const FINALIZATION_GRACE_MS = 8_000;
let stopping = false;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function connectWithRetry(connect = connectDB) {
  for (let attempt = 1; attempt <= STARTUP_ATTEMPTS && !stopping; attempt++) {
    try {
      await connect();
      return;
    } catch (error) {
      if (stopping) return;
      if (attempt === STARTUP_ATTEMPTS) throw error;
      const backoff = 1000 * 2 ** (attempt - 1);
      console.warn(`MongoDB connection attempt ${attempt} failed. Retrying in ${backoff} ms.`);
      await delay(backoff);
    }
  }
}

async function startServer() {
  try {
    await connectWithRetry();
  } catch {
    console.error(`Server startup failed after ${STARTUP_ATTEMPTS} MongoDB connection attempts.`);
    process.exit(1);
  }
  if (stopping) return;
  await timers.start();
  if (stopping) return;
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

export async function shutdownServer(rooms: Server, flush = flushDocuments) {
  let saved = false;
  const deadline = setTimeout(() => {
    console.error(saved
      ? "Shutdown deadline exceeded with outstanding server work."
      : "Shutdown deadline exceeded. Pending interview changes may be unsaved.");
    process.exit(1);
  }, SHUTDOWN_MS);

  const settling = timersFor(rooms).stop();
  const closing = rooms.close().catch(() => {
    console.error("Shutdown could not close all room connections.");
    process.exitCode = 1;
  });
  let grace: NodeJS.Timeout | undefined;
  try {
    // Start flushing even if a database operation or finalizer has stalled.
    const graceExpired = new Promise<void>((resolve) => {
      grace = setTimeout(resolve, FINALIZATION_GRACE_MS);
    });
    await Promise.race([settling, graceExpired]);
    for (let attempt = 1; ; attempt++) {
      try {
        await flush(rooms);
        saved = true;
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        await delay(1000);
      }
    }
  } catch {
    console.error("Shutdown could not confirm all pending interview saves.");
    process.exitCode = 1;
  } finally {
    clearTimeout(grace);
    await Promise.all([settling, closing]);
    await mongoose.disconnect();
    clearTimeout(deadline);
  }
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  void shutdownServer(app.locals.rooms).catch(() => {
    console.error("Shutdown failed. Pending interview changes may be unsaved.");
    process.exit(1);
  });
}

if (require.main === module) {
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  void startServer();
}
