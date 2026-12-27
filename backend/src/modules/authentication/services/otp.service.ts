import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

import Otp, {
  EMAIL_VERIFICATION_PURPOSE,
  type OtpDocument,
} from "../models/otp.model.js";

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

export interface GeneratedEmailVerificationOtp {
  /** Keep this internal; never include it in a public API response or logs. */
  otp: string;
  expiresAt: Date;
}

export type OtpVerificationResult =
  | { status: "verified" }
  | { status: "invalid" }
  | { status: "expired" }
  | { status: "consumed" }
  | { status: "locked" }
  | { status: "malformed" }
  | { status: "not_found" };

export type OtpResendResult =
  | { status: "sent"; generated: GeneratedEmailVerificationOtp }
  | { status: "cooldown"; retryAfterSeconds: number };

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

const getOtpSecret = (): string => {
  const secret = process.env.OTP_SECRET;
  if (!secret) {
    throw new Error("OTP_SECRET is required to generate or verify OTPs.");
  }
  if (Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("OTP_SECRET must be at least 32 bytes long.");
  }
  return secret;
};

const hashOtp = (email: string, otp: string): string =>
  createHmac("sha256", getOtpSecret())
    .update(`${EMAIL_VERIFICATION_PURPOSE}:${email}:${otp}`)
    .digest("hex");

const hashesMatch = (storedHash: string, candidateHash: string): boolean => {
  const stored = Buffer.from(storedHash, "hex");
  const candidate = Buffer.from(candidateHash, "hex");
  return stored.length === candidate.length && timingSafeEqual(stored, candidate);
};

const isValidStoredOtp = (record: OtpDocument): boolean =>
  typeof record.otpHash === "string" &&
  /^[a-f\d]{64}$/i.test(record.otpHash) &&
  record.expiresAt instanceof Date &&
  Number.isFinite(record.expiresAt.getTime()) &&
  Number.isInteger(record.attempts) &&
  record.attempts >= 0 &&
  Number.isInteger(record.maxAttempts) &&
  record.maxAttempts > 0 &&
  record.attempts <= record.maxAttempts &&
  (record.consumedAt === undefined ||
    (record.consumedAt instanceof Date && Number.isFinite(record.consumedAt.getTime())));

const createOtp = (): string => randomInt(100_000, 1_000_000).toString();

const issueOtp = async (
  emailInput: string,
  enforceCooldown: boolean,
): Promise<OtpResendResult> => {
  const email = normalizeEmail(emailInput);
  const now = new Date();
  const otp = createOtp();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  const updateFilter = {
    email,
    purpose: EMAIL_VERIFICATION_PURPOSE,
    ...(enforceCooldown
      ? {
          $or: [
            { lastSentAt: { $lte: new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS) } },
          ],
        }
      : {}),
  };

  try {
    const updated = await Otp.findOneAndUpdate(
      updateFilter,
      {
        $set: {
          otpHash: hashOtp(email, otp),
          attempts: 0,
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresAt,
          lastSentAt: now,
        },
        $unset: { consumedAt: "" },
        $setOnInsert: { email, purpose: EMAIL_VERIFICATION_PURPOSE },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true },
    );

    if (!updated) {
      throw new Error("Failed to store OTP.");
    }

    return { status: "sent", generated: { otp, expiresAt } };
  } catch (error) {
    // With the unique email/purpose index, a competing upsert can win the race.
    if (enforceCooldown && isDuplicateKeyError(error)) {
      const current = await Otp.findOne({
        email,
        purpose: EMAIL_VERIFICATION_PURPOSE,
      }).select("lastSentAt");

      if (current) {
        const seconds = Math.ceil(
          (current.lastSentAt.getTime() + OTP_RESEND_COOLDOWN_MS - Date.now()) / 1000,
        );
        if (seconds > 0) {
          return { status: "cooldown", retryAfterSeconds: seconds };
        }
        return issueOtp(email, true);
      }
    }
    throw error;
  }
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === 11000;

/**
 * Creates or replaces the email verification OTP. The plaintext is returned only
 * for an internal caller to hand to a future email service; never expose it via an API.
 */
export const generateEmailVerificationOtp = async (
  email: string,
): Promise<GeneratedEmailVerificationOtp> => {
  const result = await issueOtp(email, false);
  if (result.status !== "sent") {
    throw new Error("Unexpected OTP cooldown while generating an OTP.");
  }
  return result.generated;
};

/** Replaces an OTP only when the resend cooldown has elapsed. */
export const resendEmailVerificationOtp = async (email: string): Promise<OtpResendResult> =>
  issueOtp(email, true);

/** Removes a code that could not be delivered, without touching a newer code. */
export const discardUndeliveredEmailVerificationOtp = async (
  emailInput: string,
  candidateOtp: string,
): Promise<void> => {
  const email = normalizeEmail(emailInput);
  await Otp.deleteOne({
    email,
    purpose: EMAIL_VERIFICATION_PURPOSE,
    otpHash: hashOtp(email, candidateOtp),
    consumedAt: { $exists: false },
  });
};

/** Checks expiry and state explicitly; TTL deletion is only eventual cleanup. */
export const verifyEmailVerificationOtp = async (
  emailInput: string,
  candidateOtp: string,
): Promise<OtpVerificationResult> => {
  const email = normalizeEmail(emailInput);
  const now = new Date();
  const record = await Otp.findOne({
    email,
    purpose: EMAIL_VERIFICATION_PURPOSE,
  }).select("otpHash attempts maxAttempts expiresAt consumedAt");

  if (!record) return { status: "not_found" };
  if (!isValidStoredOtp(record)) return { status: "malformed" };
  if (record.expiresAt.getTime() <= now.getTime()) return { status: "expired" };
  if (record.consumedAt) return { status: "consumed" };
  if (record.attempts >= record.maxAttempts) return { status: "locked" };

  const candidateHash = hashOtp(email, candidateOtp);
  if (!hashesMatch(record.otpHash, candidateHash)) {
    const incremented = await Otp.findOneAndUpdate(
      {
        _id: record._id,
        otpHash: record.otpHash,
        expiresAt: { $gt: now },
        consumedAt: { $exists: false },
        $expr: { $lt: ["$attempts", "$maxAttempts"] },
      },
      { $inc: { attempts: 1 } },
      { returnDocument: "after" },
    ).select("attempts maxAttempts");

    if (!incremented) {
      const latest = await Otp.findById(record._id).select("attempts maxAttempts expiresAt consumedAt");
      if (!latest) return { status: "not_found" };
      if (latest.expiresAt.getTime() <= Date.now()) return { status: "expired" };
      if (latest.consumedAt) return { status: "consumed" };
      if (latest.otpHash !== record.otpHash) {
        return { status: "invalid" };
      }

      if (latest.attempts >= latest.maxAttempts) {
        return { status: "locked" };
      }

      return { status: "invalid" };
    }
    return incremented.attempts >= incremented.maxAttempts ? { status: "locked" } : { status: "invalid" };
  }

  const consumed = await Otp.findOneAndUpdate(
    {
      _id: record._id,
      otpHash: record.otpHash,
      expiresAt: { $gt: now },
      consumedAt: { $exists: false },
      $expr: { $lt: ["$attempts", "$maxAttempts"] },
    },
    { $set: { consumedAt: now } },
    { returnDocument: "after" },
  ).select("_id");

  return consumed ? { status: "verified" } : getCurrentFailureState(record._id);
};

const getCurrentFailureState = async (
  id: OtpDocument["_id"],
): Promise<OtpVerificationResult> => {
  const latest = await Otp.findById(id).select("attempts maxAttempts expiresAt consumedAt");
  if (!latest) return { status: "not_found" };
  if (latest.expiresAt.getTime() <= Date.now()) return { status: "expired" };
  if (latest.consumedAt) return { status: "consumed" };
  return { status: "locked" };
};
