import { MAX_REPLAY } from "../../session-replay/services/recording.js";
import { mongo, Schema, model, type Document, type Types } from "mongoose";

export type InterviewStatus = "scheduled" | "live" | "ended" | "cancelled";

export interface InterviewDocument extends Document {
  interviewerId: Types.ObjectId;
  title: string;
  description?: string;
  problemStatement?: string;
  invitationEmailAt?: Date;
  durationMinutes: number;
  programmingLanguage: string;
  codeSnapshot?: Buffer;
  replayData?: Buffer;
  snapshotRevision?: number;
  snapshotSavedAt?: Date;
  scheduledAt?: Date;
  startedAt?: Date;
  endedAt?: Date;
  deletedAt?: Date;
  invitationTokenHash: string;
  invitationExpiresAt: Date;
  consumedAt?: Date;
  candidateName?: string;
  guestHash?: string;
  revokedGuestHashes?: string[];
  guestExpiresAt?: Date;
  status: InterviewStatus;
  createdAt: Date;
  updatedAt: Date;
}

const interviewSchema = new Schema<InterviewDocument>(
  {
    interviewerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    problemStatement: { type: String, required: true, trim: true, maxlength: 10000 },
    invitationEmailAt: Date,
    description: { type: String, trim: true, maxlength: 2000 },
    durationMinutes: { type: Number, required: true, min: 1, max: 480 },
    programmingLanguage: {
      type: String,
      default: "JavaScript",
      required: true,
      trim: true,
      maxlength: 40,
    },
    codeSnapshot: { type: Buffer, select: false },
    replayData: {
      type: Buffer,
      select: false,
      validate: {
        validator: (value: Buffer | mongo.Binary) =>
          (value instanceof mongo.Binary ? value.length() : value.length) <= MAX_REPLAY,
        message: "Invalid recording size.",
      },
    },
    snapshotRevision: { type: Number, min: 1, select: false },
    snapshotSavedAt: { type: Date, select: false },
    scheduledAt: Date,
    startedAt: Date,
    endedAt: Date,
    deletedAt: { type: Date, select: false },
    invitationTokenHash: { type: String, required: true, unique: true, select: false },
    invitationExpiresAt: { type: Date, required: true },
    consumedAt: Date,
    candidateName: { type: String, trim: true, maxlength: 80 },
    guestHash: { type: String, select: false, unique: true, sparse: true },
    revokedGuestHashes: { type: [String], default: undefined, select: false },
    guestExpiresAt: Date,
    status: {
      type: String,
      enum: ["scheduled", "live", "ended", "cancelled"],
      default: "scheduled",
      required: true,
    },
  },
  { timestamps: true },
);

interviewSchema.index({ interviewerId: 1, createdAt: -1, _id: -1 });
interviewSchema.index({ interviewerId: 1, status: 1, createdAt: -1, _id: -1 });

const Interview = model<InterviewDocument>("Interview", interviewSchema);

export default Interview;
