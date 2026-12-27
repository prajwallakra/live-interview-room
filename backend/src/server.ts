import "dotenv/config";
import mongoose from "mongoose";
import { flushDocuments } from "./modules/live-collaboration/sockets/document.socket.js";

import cors from "cors";
import express from "express";
import { createServer } from "node:http";

import { connectDB } from "./shared/database/database.js";
import authRoutes from "./modules/authentication/routes/auth.routes.js";
import healthRoutes from "./shared/routes/health.routes.js";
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

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/interviews", interviewRoutes);
app.use("/api/invites", admissionRoutes);

const httpServer = createServer(app);
app.locals.rooms = attachRooms(httpServer);

const PORT = Number(process.env.PORT) || 5000;

const startServer = async (): Promise<void> => {
  try {
    await connectDB();

    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch {
    console.error("Server startup failed because database connection failed.");
    process.exit(1);
  }
};

void startServer();

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  const rooms = app.locals.rooms;
  const closing = rooms.close();
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await flushDocuments(rooms);
        break;
      } catch {
        if (attempt >= 3) throw new Error("Shutdown save failed");
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } catch {
    console.error("Shutdown could not confirm all pending interview saves.");
    process.exitCode = 1;
  } finally {
    await closing;
    await mongoose.disconnect();
  }
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
