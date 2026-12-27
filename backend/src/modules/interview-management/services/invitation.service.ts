import { sendBrevo } from "../../../shared/services/brevo.js";
import { hashToken } from "../../../shared/utils/token.js";
import User from "../../authentication/models/user.model.js";
import Interview from "../models/interview.model.js";
import { invitationUrl } from "./interview.service.js";

export async function sendInvitation(interviewerId: string, id: string, email: string, token: string) {
  const owner = await User.findById(interviewerId).select("name");
  if (!owner) return "unavailable";
  const now = new Date();
  const active = {
    _id: id,
    interviewerId,
    invitationTokenHash: hashToken(token),
    status: "scheduled",
    consumedAt: { $exists: false },
    invitationExpiresAt: { $gt: now },
  } as const;
  // Reserve before sending so two parallel requests cannot both reach Brevo.
  const interview = await Interview.findOneAndUpdate(
    {
      ...active,
      $or: [
        { invitationEmailAt: { $exists: false } },
        { invitationEmailAt: { $lte: new Date(now.getTime() - 60000) } },
      ],
    },
    { $set: { invitationEmailAt: now } },
    { returnDocument: "after" },
  ).select("title durationMinutes scheduledAt");
  if (!interview) return (await Interview.exists(active)) ? "cooldown" : "unavailable";

  const label = (value: string) => value.replace(/\s+/g, " ").slice(0, 120);
  const message = [
    "Live Interview Room",
    "",
    label(owner.name) + " invited you to a coding interview.",
    "Interview: " + label(interview.title),
    "Duration: " + interview.durationMinutes + " minutes",
    ...(interview.scheduledAt ? ["Scheduled: " + interview.scheduledAt.toUTCString()] : []),
    "",
    "Join your interview using this private, single-use link:",
    invitationUrl(token),
    "",
    "No account required. Enter your display name near the start time and wait for the interviewer.",
  ].join("\n");
  try {
    await sendBrevo(email, "Your coding interview invitation", message);
    return "sent";
  } catch {
    await Interview.updateOne(
      { _id: id, interviewerId, invitationEmailAt: now },
      { $unset: { invitationEmailAt: 1 } },
    );
    return "failed";
  }
}
