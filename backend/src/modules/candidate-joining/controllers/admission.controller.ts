import type { Request, Response } from "express";
import { admission, invitation } from "../validators/admission.validation.js";
import { reserveCandidate, resolveInvitation } from "../services/admission.js";

const unavailable = (res: Response) => {
  res
    .status(410)
    .json({ success: false, message: "Invitation invalid, expired, cancelled or already used." });
};

export async function resolve(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const input = invitation.safeParse(req.body);
  if (!input.success) return unavailable(res);
  try {
    const data = await resolveInvitation(input.data.token, req.authUserId);
    if (!data) return unavailable(res);
    res.json({ success: true, data });
  } catch {
    res.status(503).json({ success: false, message: "Unable to check this invitation right now." });
  }
}

export async function admit(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  const input = admission.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ success: false, message: "Check the invitation and display name." });
    return;
  }
  try {
    const guest = await reserveCandidate(input.data.token, input.data.displayName, req.authUserId);
    if (!guest) return unavailable(res);
    res.status(201).json({ success: true, data: guest });
  } catch {
    res.status(503).json({ success: false, message: "Unable to join right now." });
  }
}
