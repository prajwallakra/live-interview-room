import { randomBytes } from "node:crypto";
import Interview from "../../interview-management/models/interview.model.js";
import { hashToken } from "../../../shared/utils/token.js";

function activeInvite(token: string) {
  return {
    invitationTokenHash: hashToken(token),
    status: "scheduled",
    invitationExpiresAt: { $exists: true },
    $expr: { $gt: ["$invitationExpiresAt", "$$NOW"] },
  } as const;
}

export async function resolveInvitation(token: string, userId?: string) {
  const room = await Interview.findOne(activeInvite(token)).select("interviewerId consumedAt");
  if (!room) return null;
  if (userId && room.interviewerId.equals(userId)) {
    return { role: "interviewer", interviewId: room.id };
  }
  return room.consumedAt ? null : { role: "candidate" };
}

export async function reserveCandidate(
  token: string,
  displayName: string,
  userId?: string,
  credential?: string,
) {
  const guestToken = credential ?? randomBytes(32).toString("base64url");

  // One write reserves the only candidate identity, even across server processes.
  const room = await Interview.findOneAndUpdate(
    {
      ...activeInvite(token),
      consumedAt: { $exists: false },
      ...(userId ? { interviewerId: { $ne: userId } } : {}),
    },
    [
      {
        $set: {
          consumedAt: "$$NOW",
          candidateName: { $literal: displayName },
          guestHash: hashToken(guestToken),
          guestExpiresAt: {
            $add: ["$$NOW", { $multiply: [{ $add: ["$durationMinutes", 30] }, 60000] }],
          },
        },
      },
    ],
    { updatePipeline: true, returnDocument: "after" },
  )
    .select("_id guestExpiresAt")
    .catch((error: unknown) => {
      // The unique guest digest prevents using the same bearer in two interviews.
      if (error instanceof Error && "code" in error && error.code === 11000) return null;
      throw error;
    });
  if (!room) return null;
  return { interviewId: room.id, ...(credential ? {} : { guestToken }), expiresAt: room.guestExpiresAt };
}

// Recovery is read-only. Even a retry cannot renew a session or reserve a new slot.
export async function recoverCandidate(token: string, guestToken: string, userId?: string) {
  const room = await Interview.findOne({
    ...activeInvite(token),
    status: { $in: ["scheduled", "live"] },
    guestHash: hashToken(guestToken),
    consumedAt: { $type: "date" },
    $and: [{ $expr: { $gt: ["$guestExpiresAt", "$$NOW"] } }],
    ...(userId ? { interviewerId: { $ne: userId } } : {}),
  }).select("_id guestExpiresAt");
  return room ? { interviewId: room.id, expiresAt: room.guestExpiresAt } : null;
}
