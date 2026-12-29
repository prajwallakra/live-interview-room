import { Recording } from "../../session-replay/services/recording.js";
import { starterCode } from "../../live-collaboration/utils/starter-code.js";
import { hashToken } from "../../../shared/utils/token.js";
import { randomBytes } from "node:crypto";
import { Types } from "mongoose";

import Interview, { type InterviewDocument } from "../models/interview.model.js";
import type { CreateInterviewInput } from "../validators/interview.validation.js";

export class InterviewNotFoundError extends Error {
  constructor() {
    super("Interview not found.");
    this.name = "InterviewNotFoundError";
  }
}

const apiStatus = {
  scheduled: "NOT_STARTED",
  live: "LIVE",
  ended: "ENDED",
  cancelled: "CANCELLED",
} as const;
export class InterviewConflictError extends Error {}

function invitationExpiry(start?: Date) {
  return new Date(Math.max(Date.now(), start?.getTime() ?? 0) + 86400000);
}

export interface InterviewView {
  id: string;
  title: string;
  description?: string;
  problemStatement?: string;
  candidateName?: string;
  invitationStatus: "pending" | "consumed" | "expired" | "revoked";
  durationMinutes: number;
  programmingLanguage: string;
  scheduledAt?: Date;
  status: (typeof apiStatus)[InterviewDocument["status"]];
  invitationExpiresAt: Date;
  consumedAt?: Date;
  guestExpiresAt?: Date;
  startedAt?: Date;
  endedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatedInterview extends InterviewView {
  invitationLink: string;
}

const toView = (interview: InterviewDocument): InterviewView => {
  const view: InterviewView = {
    id: interview._id.toString(),
    title: interview.title,
    durationMinutes: interview.durationMinutes,
    programmingLanguage: interview.programmingLanguage,
    status: apiStatus[interview.status],
    invitationExpiresAt: interview.invitationExpiresAt,
    ...(interview.consumedAt && { consumedAt: interview.consumedAt }),
    ...(interview.guestExpiresAt && { guestExpiresAt: interview.guestExpiresAt }),
    ...(interview.startedAt && { startedAt: interview.startedAt }),
    ...(interview.endedAt && { endedAt: interview.endedAt }),
    invitationStatus: ["cancelled", "ended"].includes(interview.status)
      ? "revoked"
      : interview.consumedAt
        ? "consumed"
        : interview.invitationExpiresAt > new Date()
          ? "pending"
          : "expired",
    createdAt: interview.createdAt,
    updatedAt: interview.updatedAt,
  };
  if (interview.description !== undefined) view.description = interview.description;
  if (interview.scheduledAt !== undefined) view.scheduledAt = interview.scheduledAt;
  if (interview.problemStatement) view.problemStatement = interview.problemStatement;
  if (interview.candidateName) view.candidateName = interview.candidateName;
  return view;
};

const createUniqueInterview = async (
  interviewerId: string,
  input: CreateInterviewInput,
): Promise<{ interview: InterviewDocument; token: string }> => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = randomBytes(32).toString("base64url");
    try {
      const interview = await Interview.create({
        interviewerId: new Types.ObjectId(interviewerId),
        title: input.title,
        problemStatement: input.problemStatement,
        durationMinutes: input.durationMinutes,
        programmingLanguage: input.programmingLanguage,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}),
        invitationTokenHash: hashToken(token),
        invitationExpiresAt: invitationExpiry(
          input.scheduledAt ? new Date(input.scheduledAt) : undefined,
        ),
        status: "scheduled",
      });
      return { interview, token };
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000 &&
        attempt < 2
      ) {
        continue;
      }
      throw error;
    }
  }
  throw new Error("Could not create a unique invitation token.");
};

export const createInterview = async (
  interviewerId: string,
  input: CreateInterviewInput,
): Promise<CreatedInterview> => {
  const { interview, token } = await createUniqueInterview(interviewerId, input);
  return { ...toView(interview), invitationLink: invitationUrl(token) };
};

export function invitationUrl(token: string) {
  const appUrl = (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${appUrl}/join/${token}`;
}

export async function regenerateInvitation(
  interviewerId: string,
  interviewId: string,
  replaceAdmitted = false,
) {
  const owner = { _id: interviewId, interviewerId, deletedAt: { $exists: false } };
  const current = await Interview.findOne(owner).select(
    "scheduledAt status consumedAt +guestHash +invitationTokenHash",
  );
  if (!current) throw new InterviewNotFoundError();
  if (current.status !== "scheduled")
    throw new InterviewConflictError("Invitations can only be regenerated before the interview starts.");
  if (Boolean(current.consumedAt) !== replaceAdmitted)
    throw new InterviewConflictError("Candidate admission changed. Refresh and confirm the replacement.");

  const token = randomBytes(32).toString("base64url");
  // Compare both the invitation and admission in the write that revokes them.
  const updated = await Interview.findOneAndUpdate(
    {
      ...owner,
      status: "scheduled",
      consumedAt: current.consumedAt ?? { $exists: false },
      invitationTokenHash: current.invitationTokenHash,
    },
    {
      $set: {
        invitationTokenHash: hashToken(token),
        invitationExpiresAt: invitationExpiry(current.scheduledAt),
      },
      $unset: { consumedAt: 1, candidateName: 1, guestHash: 1, guestExpiresAt: 1 },
      ...(current.guestHash && { $addToSet: { revokedGuestHashes: current.guestHash } }),
    },
    { returnDocument: "after", runValidators: true },
  );
  if (!updated)
    throw new InterviewConflictError(
      "This invitation changed or is no longer replaceable. Refresh the interview.",
    );
  return {
    invitation: { ...toView(updated), invitationLink: invitationUrl(token) },
    revokedGuestHash: current.guestHash,
  };
}

export const getInterview = async (
  interviewerId: string,
  interviewId: string,
  readConcern?: "majority",
): Promise<InterviewView> => {
  const query = Interview.findOne({
    _id: interviewId,
    interviewerId,
    deletedAt: { $exists: false },
  }).select("-invitationTokenHash");
  if (readConcern) query.readConcern(readConcern);
  const interview = await query.exec();
  if (!interview) throw new InterviewNotFoundError();
  return toView(interview);
};

export async function updateProblemStatement(interviewerId: string, id: string, problemStatement: string) {
  const owner = { _id: id, interviewerId, deletedAt: { $exists: false } };
  // Check the lifecycle in the write itself so a concurrent start locks the question.
  const updated = await Interview.findOneAndUpdate(
    { ...owner, status: "scheduled", startedAt: { $exists: false }, endedAt: { $exists: false } },
    { $set: { problemStatement } },
    { returnDocument: "after", runValidators: true },
  ).select("problemStatement");
  if (updated) return { problemStatement: updated.problemStatement };
  if (!(await Interview.exists(owner))) throw new InterviewNotFoundError();
  throw new InterviewConflictError("The problem statement is locked. Only upcoming interviews can be edited.");
}

export const cancelInterview = async (
  interviewerId: string,
  interviewId: string,
): Promise<InterviewView> => {
  const interview = await Interview.findOneAndUpdate(
    { _id: interviewId, interviewerId, status: "scheduled" },
    {
      $unset: { guestHash: 1 },
      $set: {
        status: "cancelled",
        invitationTokenHash: hashToken(randomBytes(32).toString("base64url")),
      },
    },
    { returnDocument: "after", runValidators: true },
  )
    .select("-invitationTokenHash")
    .exec();
  if (interview) return toView(interview);
  const current = await getInterview(interviewerId, interviewId);
  if (current.status === "CANCELLED") return current;
  throw new InterviewConflictError("Only interviews that have not started can be cancelled.");
};

export async function transitionInterview(
  interviewerId: string,
  interviewId: string,
  action: "start" | "end",
  finalRevision?: number,
): Promise<InterviewView> {
  const owner = { _id: interviewId, interviewerId, deletedAt: { $exists: false } };
  const starting = action === "start";
  if (!starting && !finalRevision) throw new Error("Final document revision required");
  // Pin the actual template at start, even if the instance restarts before the first snapshot.
  const initial = starting ? await Interview.findOne(owner).select("programmingLanguage").lean() : null;
  if (starting && !initial) throw new InterviewNotFoundError();
  const language = initial?.programmingLanguage ?? "";
  const code = starterCode(language);
  // Check ownership, state and admission in the same write as the transition.
  const interview = await Interview.findOneAndUpdate(
    starting
      ? {
          ...owner,
          status: "scheduled", programmingLanguage: language,
          consumedAt: { $type: "date" },
          guestHash: { $type: "string", $regex: /^[a-f0-9]{64}$/ },
          guestExpiresAt: { $type: "date" },
          $expr: { $gt: ["$guestExpiresAt", "$$NOW"] },
        }
      : { ...owner, status: "live", snapshotRevision: finalRevision! },
    starting
      ? { $set: { status: "live", replayData: Recording.start(code, language).frame(0, code, language) }, $currentDate: { startedAt: true }, $unset: { revokedGuestHashes: 1 } }
      : { $set: { status: "ended" }, $currentDate: { endedAt: true }, $unset: { guestHash: 1 } },
    {
      returnDocument: "after",
      runValidators: true,
      ...(!starting && { writeConcern: { w: "majority" as const } }),
    },
  );
  if (interview) return toView(interview);
  if (!(await Interview.exists(owner))) throw new InterviewNotFoundError();
  throw new InterviewConflictError(
    starting
      ? "Start requires a waiting interview and an admitted candidate with an active session."
      : "Only a live interview can be ended.",
  );
}

export async function deleteInterview(interviewerId: string, interviewId: string) {
  const owner = { _id: interviewId, interviewerId, deletedAt: { $exists: false } };
  // Revoke the invitation in the same operation that hides a waiting room.
  // An ended room retains its final state and snapshot.
  const removed = await Interview.findOneAndUpdate(
    { ...owner, status: { $in: ["scheduled", "cancelled", "ended"] } },
    [
      {
        $set: {
          deletedAt: "$$NOW",
          status: { $cond: [{ $eq: ["$status", "scheduled"] }, "cancelled", "$status"] },
          invitationTokenHash: hashToken(randomBytes(32).toString("base64url")),
          guestHash: "$$REMOVE",
        },
      },
    ],
    { updatePipeline: true, returnDocument: "after" },
  ).select("_id");
  if (removed) return removed._id.toString();
  if (!(await Interview.exists(owner))) throw new InterviewNotFoundError();
  throw new InterviewConflictError("End this live interview before deleting it.");
}

export async function interviewPage(
  interviewerId: string,
  page: number,
  status: "all" | InterviewDocument["status"],
  limit: number,
  dates: {
    dateField: "createdAt" | "scheduledAt";
    from?: string | undefined;
    until?: string | undefined;
  } = { dateField: "createdAt" },
) {
  const filter = {
    interviewerId: new Types.ObjectId(interviewerId),
    deletedAt: { $exists: false },
    ...(dates.from || dates.until
      ? {
          [dates.dateField]: {
            ...(dates.from ? { $gte: new Date(dates.from) } : {}),
            ...(dates.until ? { $lt: new Date(dates.until) } : {}),
          },
        }
      : {}),
  };
  const counts = { all: 0, scheduled: 0, live: 0, ended: 0, cancelled: 0 };
  const groups = await Interview.aggregate<{ _id: string; count: number }>([
    { $match: filter },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  for (const { _id, count } of groups) {
    counts.all += count;
    if (_id === "scheduled" || _id === "live" || _id === "ended" || _id === "cancelled")
      counts[_id] = count;
  }
  const current = Math.min(page, Math.max(1, Math.ceil(counts[status] / limit)));
  const items = await Interview.find({ ...filter, ...(status === "all" ? {} : { status }) })
    .select({ description: 0, problemStatement: 0 })
    .sort({ createdAt: -1, _id: -1 })
    .skip((current - 1) * limit)
    .limit(limit);
  const { scheduled, ...rest } = counts;
  return {
    items: items.map(toView),
    counts: { ...rest, notStarted: scheduled },
    pagination: {
      page: current,
      limit,
      total: counts[status],
      totalPages: Math.ceil(counts[status] / limit),
    },
  };
}
