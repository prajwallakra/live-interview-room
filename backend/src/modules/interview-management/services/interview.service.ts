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
  status: InterviewDocument["status"];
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
    status: interview.status,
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
        ...(input.problemStatement ? { problemStatement: input.problemStatement } : {}),
        durationMinutes: input.durationMinutes,
        programmingLanguage: input.programmingLanguage,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}),
        invitationTokenHash: hashToken(token),
        invitationExpiresAt: new Date(
          Math.max(Date.now(), input.scheduledAt ? Date.parse(input.scheduledAt) : 0) + 86400000,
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

export const listInterviews = async (interviewerId: string): Promise<InterviewView[]> => {
  const interviews = await Interview.find({ interviewerId })
    .select("-invitationTokenHash")
    .sort({ createdAt: -1 })
    .exec();
  return interviews.map(toView);
};

export const getInterview = async (
  interviewerId: string,
  interviewId: string,
): Promise<InterviewView> => {
  const interview = await Interview.findOne({ _id: interviewId, interviewerId })
    .select("-invitationTokenHash")
    .exec();
  if (!interview) throw new InterviewNotFoundError();
  return toView(interview);
};

export const cancelInterview = async (
  interviewerId: string,
  interviewId: string,
): Promise<InterviewView> => {
  const interview = await Interview.findOneAndUpdate(
    { _id: interviewId, interviewerId, status: { $in: ["scheduled", "cancelled"] } },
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
  if (!interview) throw new InterviewNotFoundError();
  return toView(interview);
};

export async function interviewPage(
  interviewerId: string,
  page: number,
  status: "all" | "scheduled" | "live" | "ended",
) {
  const pageSize = 6;
  const counts = { all: 0, scheduled: 0, live: 0, ended: 0 };
  const groups = await Interview.aggregate<{ _id: string; count: number }>([
    { $match: { interviewerId: new Types.ObjectId(interviewerId) } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  for (const { _id, count } of groups) {
    counts.all += count;
    if (_id === "scheduled" || _id === "live" || _id === "ended") counts[_id] = count;
  }
  const current = Math.min(page, Math.max(1, Math.ceil(counts[status] / pageSize)));
  const items = await Interview.find({ interviewerId, ...(status === "all" ? {} : { status }) })
    .select({ description: 0, problemStatement: 0 })
    .sort({ createdAt: -1, _id: -1 })
    .skip((current - 1) * pageSize)
    .limit(pageSize);
  return { items: items.map(toView), counts, page: current, pageSize };
}
