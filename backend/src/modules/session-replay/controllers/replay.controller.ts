import type { Request, Response } from "express";
import Interview from "../../interview-management/models/interview.model.js";
import { decodeRecording } from "../services/recording.js";

export async function replay(req: Request, res: Response) {
  const id = req.params.id;
  const missing = () => res.status(404).json({ success: false, message: "Interview not found." });
  if (!req.authUserId || typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) return missing();
  try {
    const row = await Interview.findOne({ _id: id, interviewerId: req.authUserId, deletedAt: { $exists: false } })
      .select("title problemStatement status startedAt endedAt durationMinutes programmingLanguage +replayData +snapshotRevision")
      .readConcern("majority");
    if (!row) return missing();
    if (row.status !== "ended")
      return res.status(409).json({ success: false, message: "Replay is available after the interview ends." });
    const meta = { title: row.title, problemStatement: row.problemStatement, startedAt: row.startedAt, language: row.programmingLanguage };
    if (!row.replayData)
      return res.json({ success: true, data: { ...meta, status: "unavailable" } });
    try {
      const { history, elapsed, mode } = decodeRecording(row.replayData, row.snapshotRevision ?? -1);
      const durationMs = Math.min(row.durationMinutes * 60_000, row.endedAt!.getTime() - row.startedAt!.getTime());
      if (!Number.isSafeInteger(durationMs) || durationMs < 0 || elapsed > row.durationMinutes * 60_000 ||
          (!history.partial && mode !== row.programmingLanguage)) throw new Error("Invalid replay");
      return res.json({ success: true, data: {
        ...meta, status: history.partial ? "partial" : "complete", version: history.version,
        durationMs: Math.max(durationMs, elapsed), initialCode: history.initialCode,
        initialLanguage: history.initialLanguage, events: history.events,
      } });
    } catch {
      return res.status(500).json({ success: false, message: "This recording could not be verified." });
    }
  } catch {
    return res.status(503).json({ success: false, message: "Replay is temporarily unavailable." });
  }
}
