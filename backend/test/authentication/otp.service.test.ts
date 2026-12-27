import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";

import Otp, { EMAIL_VERIFICATION_PURPOSE } from "../../src/modules/authentication/models/otp.model.js";
import {
  resendEmailVerificationOtp,
  verifyEmailVerificationOtp,
} from "../../src/modules/authentication/services/otp.service.js";

const TEST_SECRET = "otp-test-secret-that-is-at-least-32-bytes-long";
const EMAIL = "candidate@example.com";
const CODE = "482913";
const HASH = createHmac("sha256", TEST_SECRET)
  .update(`${EMAIL_VERIFICATION_PURPOSE}:${EMAIL}:${CODE}`)
  .digest("hex");

const originalEnvSecret = process.env.OTP_SECRET;
const originalFindOne = Otp.findOne;
const originalFindOneAndUpdate = Otp.findOneAndUpdate;
const originalFindById = Otp.findById;

afterEach(() => {
  if (originalEnvSecret === undefined) {
    delete process.env.OTP_SECRET;
  } else {
    process.env.OTP_SECRET = originalEnvSecret;
  }
  Object.defineProperty(Otp, "findOne", { configurable: true, writable: true, value: originalFindOne });
  Object.defineProperty(Otp, "findOneAndUpdate", {
    configurable: true,
    writable: true,
    value: originalFindOneAndUpdate,
  });
  Object.defineProperty(Otp, "findById", { configurable: true, writable: true, value: originalFindById });
});

interface FakeOtpRecord {
  _id: string;
  email: string;
  purpose: typeof EMAIL_VERIFICATION_PURPOSE;
  otpHash?: unknown;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  lastSentAt: Date;
  consumedAt?: Date;
}

const makeRecord = (overrides: Partial<FakeOtpRecord> = {}): FakeOtpRecord => ({
  _id: "otp-record-id",
  email: EMAIL,
  purpose: EMAIL_VERIFICATION_PURPOSE,
  otpHash: HASH,
  attempts: 0,
  maxAttempts: 5,
  expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  lastSentAt: new Date(),
  ...overrides,
});

const mockMethod = (name: string, implementation: (...args: never[]) => unknown): void => {
  Object.defineProperty(Otp, name, {
    configurable: true,
    writable: true,
    value: implementation,
  });
};

const mockFindOne = (
  record: FakeOtpRecord | null,
  onSelect?: (fields: string) => void,
): void => {
  mockMethod("findOne", (() => ({
    select: async (fields: string) => {
      onSelect?.(fields);
      return record;
    },
  })) as (...args: never[]) => unknown);
};

const mockFindById = (getRecord: () => FakeOtpRecord | null): void => {
  mockMethod("findById", (() => ({ select: async () => getRecord() })) as (...args: never[]) => unknown);
};

const mockUpdate = (
  implementation: (filter: Record<string, unknown>, update: Record<string, unknown>) => FakeOtpRecord | null,
): void => {
  mockMethod(
    "findOneAndUpdate",
    ((filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const result = implementation(filter, update);
      return { select: async () => result };
    }) as (...args: never[]) => unknown,
  );
};

test("Mongoose projection selects otpHash under its stored field name", () => {
  const projection = Otp.findOne({
    email: EMAIL,
    purpose: EMAIL_VERIFICATION_PURPOSE,
  }).select("otpHash attempts maxAttempts expiresAt consumedAt").projection();

  assert.equal(projection?.otpHash, 1);
  assert.equal(projection?.["+otpHash"], undefined);
});

test("verifies a correct OTP and requests the actual otpHash field", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  let record = makeRecord();
  let selectedFields = "";
  mockFindOne(record, (fields) => {
    selectedFields = fields;
  });
  mockUpdate((_filter, update) => {
    const set = update.$set as { consumedAt: Date };
    record = { ...record, consumedAt: set.consumedAt };
    return record;
  });

  const result = await verifyEmailVerificationOtp(EMAIL, CODE);

  assert.deepEqual(result, { status: "verified" });
  assert.equal(selectedFields, "otpHash attempts maxAttempts expiresAt consumedAt");
  assert.ok(record.consumedAt instanceof Date);
});

test("rejects an incorrect OTP and increments attempts atomically", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  let record = makeRecord();
  mockFindOne(record);
  mockUpdate((_filter, update) => {
    const increment = update.$inc as { attempts: number };
    record = { ...record, attempts: record.attempts + increment.attempts };
    return record;
  });

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, "000000"), { status: "invalid" });
  assert.equal(record.attempts, 1);
});

test("reports an expired OTP without consuming it", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(makeRecord({ expiresAt: new Date(Date.now() - 1_000) }));

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "expired" });
});

test("reports an already consumed OTP", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(makeRecord({ consumedAt: new Date() }));

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "consumed" });
});

test("reports a missing OTP", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(null);

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "not_found" });
});

test("returns a controlled malformed result when otpHash is missing", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(makeRecord({ otpHash: undefined }));

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "malformed" });
});

test("returns a controlled malformed result when otpHash is not a SHA-256 hex digest", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(makeRecord({ otpHash: "not-a-valid-hash" }));

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "malformed" });
});

test("locks an OTP after the maximum number of attempts", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  mockFindOne(makeRecord({ attempts: 5, maxAttempts: 5 }));

  assert.deepEqual(await verifyEmailVerificationOtp(EMAIL, CODE), { status: "locked" });
});

test("allows only one of two concurrent correct verifications to consume the OTP", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  let record = makeRecord();
  mockFindOne(record);
  mockFindById(() => record);
  mockUpdate((_filter, update) => {
    if (record.consumedAt) return null;
    const set = update.$set as { consumedAt: Date };
    record = { ...record, consumedAt: set.consumedAt };
    return record;
  });

  const results = await Promise.all([
    verifyEmailVerificationOtp(EMAIL, CODE),
    verifyEmailVerificationOtp(EMAIL, CODE),
  ]);

  assert.equal(results.filter((result) => result.status === "verified").length, 1);
  assert.equal(results.filter((result) => result.status === "consumed").length, 1);
});

test("resend creates an OTP record when none exists", async () => {
  process.env.OTP_SECRET = TEST_SECRET;
  let capturedOptions: Record<string, unknown> | undefined;
  mockMethod(
    "findOneAndUpdate",
    ((
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options: Record<string, unknown>,
    ) => {
      assert.equal(filter.email, EMAIL);
      assert.deepEqual(update.$setOnInsert, { email: EMAIL, purpose: EMAIL_VERIFICATION_PURPOSE });
      capturedOptions = options;
      return Promise.resolve(makeRecord());
    }) as (...args: never[]) => unknown,
  );

  const result = await resendEmailVerificationOtp(EMAIL);

  assert.equal(result.status, "sent");
  assert.equal(capturedOptions?.upsert, true);
  assert.equal(capturedOptions?.returnDocument, "after");
});
