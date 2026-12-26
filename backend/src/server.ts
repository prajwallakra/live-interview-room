import "dotenv/config";

import cors from "cors";
import express from "express";
import { createServer } from "node:http";

import { connectDB } from "./config/database.js";
import authRoutes from "./routes/auth.routes.js";
import healthRoutes from "./routes/health.routes.js";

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

const httpServer = createServer(app);

const PORT = Number(process.env.PORT) || 5000;

const startServer = async (): Promise<void> => {
  try {
    await connectDB();

    httpServer.listen(PORT, () => {
      console.log(`Server running at http://localhost:${PORT}`);
    });
  } catch {
    console.error("Server startup failed because database connection failed.");
    process.exit(1);
  }
};

void startServer();
