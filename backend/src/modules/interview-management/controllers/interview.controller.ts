import type { Server } from "socket.io";
import {
  closeDocument,
  openDocument,
  setEnding,
} from "../../live-collaboration/sockets/document.socket.js";
import { notifyLifecycle } from "../../candidate-joining/sockets/room.socket.js";
import { sendInvitation } from "../services/invitation.service.js";
import type { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";

import {
  transitionInterview,
  cancelInterview,
  createInterview,
  deleteInterview,
  getInterview,
  InterviewNotFoundError,
  regenerateInvitation,
  InterviewConflictError,
  interviewPage,
} from "../services/interview.service.js";
import {
  createInterviewSchema,
  pageSchema,
  invitationSchema,
} from "../validators/interview.validation.js";

const sendValidationError = (res: Response, error: z.ZodError): void => {
  res.status(400).json({
    success: false,
    message: "Interview input is invalid.",
    errors: error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
  });
};

const authenticatedOwnerId = (req: Request, res: Response): string | null => {
  if (!req.authUserId) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return null;
  }
  return req.authUserId;
};

const validId = (value: string): boolean =>
  Types.ObjectId.isValid(value) && new Types.ObjectId(value).toString() === value.toLowerCase();

const sendServiceError = (res: Response, error: unknown): void => {
  if (error instanceof InterviewConflictError) {
    res.status(409).json({ success: false, message: error.message });
    return;
  }
  if (error instanceof InterviewNotFoundError) {
    res.status(404).json({ success: false, message: error.message });
    return;
  }
  res.status(500).json({ success: false, message: "Interview request could not be completed." });
};

export const create = async (req: Request, res: Response): Promise<void> => {
  const ownerId = authenticatedOwnerId(req, res);
  if (!ownerId) return;
  const input = createInterviewSchema.safeParse(req.body);
  if (!input.success) {
    sendValidationError(res, input.error);
    return;
  }
  try {
    const interview = await createInterview(ownerId, input.data);
    res.set?.("Cache-Control", "no-store");
    res.status(201).json({ success: true, message: "Interview created.", data: interview });
  } catch (error) {
    sendServiceError(res, error);
  }
};

export const list = async (req: Request, res: Response): Promise<void> => {
  const ownerId = authenticatedOwnerId(req, res);
  if (!ownerId) return;
  try {
    const input = pageSchema.safeParse(req.query ?? {});
    if (!input.success) return sendValidationError(res, input.error);
    const { page, status, limit } = input.data;
    const data = await interviewPage(ownerId, page, status, limit, input.data);
    res.status(200).json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error);
  }
};

export const detail = async (req: Request, res: Response): Promise<void> => {
  const ownerId = authenticatedOwnerId(req, res);
  if (!ownerId) return;
  const rawId = req.params.id;
  const interviewId = typeof rawId === "string" ? rawId : undefined;
  if (!interviewId || !validId(interviewId)) {
    res.status(404).json({ success: false, message: "Interview not found." });
    return;
  }
  try {
    const interview = await getInterview(ownerId, interviewId);
    res.status(200).json({ success: true, data: interview });
  } catch (error) {
    sendServiceError(res, error);
  }
};

export async function remove(req: Request, res: Response) {
  const owner = authenticatedOwnerId(req, res);
  if (!owner) return;
  const id = req.params.id;
  if (typeof id !== "string" || !validId(id)) return sendServiceError(res, new InterviewNotFoundError());
  try {
    const deleted = await deleteInterview(owner, id);
    req.app.locals.rooms?.in(deleted).disconnectSockets(true);
    res.json({ success: true, data: { id: deleted } });
  } catch (error) {
    sendServiceError(res, error);
  }
}

export const cancel = async (req: Request, res: Response): Promise<void> => {
  const ownerId = authenticatedOwnerId(req, res);
  if (!ownerId) return;
  const rawId = req.params.id;
  const interviewId = typeof rawId === "string" ? rawId : undefined;
  if (!interviewId || !validId(interviewId)) {
    res.status(404).json({ success: false, message: "Interview not found." });
    return;
  }
  try {
    const interview = await cancelInterview(ownerId, interviewId);
    req.app?.locals.rooms?.in(interview.id).disconnectSockets(true);
    res.status(200).json({ success: true, message: "Interview cancelled.", data: interview });
  } catch (error) {
    sendServiceError(res, error);
  }
};

export async function invite(req: Request, res: Response) {
  const owner = authenticatedOwnerId(req, res);
  if (!owner) return;
  const id = req.params.id;
  if (typeof id !== "string" || !validId(id)) return sendServiceError(res, new InterviewNotFoundError());
  const input = invitationSchema.safeParse(req.body);
  if (!input.success) return sendValidationError(res, input.error);
  try {
    const result = await sendInvitation(owner, id, input.data.email, input.data.token);
    if (result === "sent") {
      res.json({ success: true, data: { sent: true } });
      return;
    }
    const failures = {
      unavailable: { status: 404, message: "This invitation is unavailable or has already been used." },
      cooldown: { status: 429, message: "Wait one minute between invitation emails." },
      failed: { status: 503, message: "Email could not be sent. Retry or copy the invitation link." },
    };
    const failure = failures[result];
    res.status(failure.status).json({ success: false, message: failure.message });
  } catch (error) {
    sendServiceError(res, error);
  }
}

export async function regenerate(req: Request, res: Response) {
  const owner = authenticatedOwnerId(req, res);
  if (!owner) return;
  const id = req.params.id;
  if (typeof id !== "string" || !validId(id)) return sendServiceError(res, new InterviewNotFoundError());
  try {
    const data = await regenerateInvitation(owner, id);
    res.set("Cache-Control", "no-store").json({ success: true, data });
  } catch (error) {
    sendServiceError(res, error);
  }
}

class SaveFailed extends Error {}

async function endInterview(io: Server, owner: string, id: string) {
  // Verify ownership before freezing a shared session. The final database
  // transition checks owner, status and the successfully flushed revision again.
  const current = await getInterview(owner, id);
  if (current.status !== "LIVE") throw new InterviewConflictError("Only a live interview can be ended.");
  const session = await openDocument(io, id).catch(async () => {
    if ((await getInterview(owner, id)).status !== "LIVE")
      throw new InterviewConflictError("The interview has already ended.");
    throw new SaveFailed();
  });
  if (session.ending) throw new InterviewConflictError("The interview is already ending.");
  setEnding(io, id, true);
  let revision: number;
  try {
    revision = await session.writer.flush();
  } catch {
    setEnding(io, id, false);
    throw new SaveFailed();
  }
  try {
    return await transitionInterview(owner, id, "end", revision);
  } catch (error) {
    // Resolve an ambiguous write acknowledgement before re-enabling edits.
    const latest = await getInterview(owner, id).catch(() => {
      // The document is durable. Drop this frozen session and require fresh
      // database authorization rather than let a possibly ended room edit.
      closeDocument(io, id);
      io.in(id).disconnectSockets(true);
      throw error;
    });
    if (latest.status === "ENDED") return latest;
    setEnding(io, id, false);
    throw error;
  }
}

export function lifecycle(action: "start" | "end") {
  return async (req: Request, res: Response): Promise<void> => {
    const owner = authenticatedOwnerId(req, res);
    if (!owner) return;
    const id = req.params.id;
    if (typeof id !== "string" || !validId(id))
      return sendServiceError(res, new InterviewNotFoundError());
    try {
      const io: Server = req.app.locals.rooms;
      const data =
        action === "end"
          ? await endInterview(io, owner, id.toLowerCase())
          : await transitionInterview(owner, id, "start");
      await notifyLifecycle(io, data);
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) {
      if (error instanceof SaveFailed) {
        res.status(503).json({
          success: false,
          message: "Could not save the final document. The interview remains live. Retry ending it.",
        });
        return;
      }
      sendServiceError(res, error);
    }
  };
}
