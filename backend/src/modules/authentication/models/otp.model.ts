import { Schema, model, type Document } from "mongoose";

export const EMAIL_VERIFICATION_PURPOSE = "email_verification" as const;

export interface OtpDocument extends Document {
  email: string;
  purpose: typeof EMAIL_VERIFICATION_PURPOSE;
  otpHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  lastSentAt: Date;
  consumedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const otpSchema = new Schema<OtpDocument>(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    purpose: {
      type: String,
      enum: [EMAIL_VERIFICATION_PURPOSE],
      required: true,
    },
    otpHash: {
      type: String,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
      min: 1,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    lastSentAt: {
      type: Date,
      required: true,
    },
    consumedAt: {
      type: Date,
      required: false,
    },
  },
  { timestamps: true },
);

otpSchema.index({ email: 1, purpose: 1 }, { unique: true });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Otp = model<OtpDocument>("Otp", otpSchema);

export default Otp;
