import "dotenv/config";

import cors from "cors";
import express from "express";
import { createServer } from "node:http";

const app = express();

// Middleware
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
  }),
);

app.use(express.json());

// Health check API
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Live Interview Room API is running",
  });
});

// Create HTTP server (we'll attach Socket.IO to this later)
const httpServer = createServer(app);

const PORT = Number(process.env.PORT) || 5000;

httpServer.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});