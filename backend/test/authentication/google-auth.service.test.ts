import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { afterEach, test } from "node:test";

import User from "../../src/modules/authentication/models/user.model.js";
import {
  GoogleAuthConfigurationError,
  GoogleEmailUnverifiedError,
  InvalidGoogleTokenError,
  loginWithGoogle,
} from "../../src/modules/authentication/services/auth.service.js";

const GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
const JWT_SECRET = "google-auth-test-secret-with-at-least-32-bytes";
const USER_ID = "65f012345678901234567890";
const GOOGLE_ID = "google-subject-123";
const EMAIL = "google-user@example.com";

const original = {
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpires: process.env.JWT_EXPIRES_IN,
  findOne: User.findOne,
  create: User.create,
  verify: OAuth2Client.prototype.verifyIdToken,
};

afterEach(() => {
  restoreEnv("GOOGLE_CLIENT_ID", original.googleClientId);
  restoreEnv("JWT_SECRET", original.jwtSecret);
  restoreEnv("JWT_EXPIRES_IN", original.jwtExpires);
  Object.defineProperty(User, "findOne", { configurable: true, writable: true, value: original.findOne });
  Object.defineProperty(User, "create", { configurable: true, writable: true, value: original.create });
  Object.defineProperty(OAuth2Client.prototype, "verifyIdToken", {
    configurable: true, writable: true, value: original.verify,
  });
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function configure() {
  process.env.GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.JWT_EXPIRES_IN = "15m";
}

function mockGoogle(payload: Record<string, unknown> | undefined, error?: Error) {
  let audience: string | string[] | undefined;
  Object.defineProperty(OAuth2Client.prototype, "verifyIdToken", {
    configurable: true,
    writable: true,
    value: async (options: { audience: string | string[] }) => {
      audience = options.audience;
      if (error) throw error;
      return { getPayload: () => payload };
    },
  });
  return () => audience;
}

function fakeUser(overrides: Record<string, unknown> = {}) {
  const user: Record<string, unknown> = {
    _id: { toString: () => USER_ID },
    name: "Google User",
    email: EMAIL,
    emailVerified: true,
    authProviders: ["local"],
    ...overrides,
  };
  user.save = async () => user;
  return user;
}

const verifiedPayload = (overrides: Record<string, unknown> = {}) => ({
  sub: GOOGLE_ID,
  email: EMAIL,
  email_verified: true,
  name: "Google User",
  ...overrides,
});

test("creates a Google-only user, checks token audience, and issues the standard JWT response", async () => {
  configure();
  const audience = mockGoogle(verifiedPayload());
  const created: Record<string, unknown>[] = [];
  Object.defineProperty(User, "findOne", {
    configurable: true, writable: true, value: async () => null,
  });
  Object.defineProperty(User, "create", {
    configurable: true, writable: true,
    value: async (data: Record<string, unknown>) => {
      created.push(data);
      return fakeUser({ ...data, _id: { toString: () => USER_ID } });
    },
  });

  const result = await loginWithGoogle({ idToken: "signed-google-id-token" });
  const decoded = jwt.verify(result.accessToken, JWT_SECRET) as jwt.JwtPayload;

  assert.equal(audience(), GOOGLE_CLIENT_ID);
  assert.equal(created.length, 1);
  assert.equal(created[0]?.email, EMAIL);
  assert.equal(created[0]?.googleId, GOOGLE_ID);
  assert.equal(created[0]?.emailVerified, true);
  assert.deepEqual(created[0]?.authProviders, ["google"]);
  assert.equal(decoded.sub, USER_ID);
  assert.equal(decoded.exp! - decoded.iat!, 900);
  assert.deepEqual(result.user, { id: USER_ID, name: "Google User", email: EMAIL, emailVerified: true });
  assert.equal("googleId" in result.user, false);
  assert.equal("passwordHash" in result.user, false);
});

test("links an existing verified email account to Google", async () => {
  configure();
  mockGoogle(verifiedPayload());
  const account = fakeUser();
  const filters: Record<string, unknown>[] = [];
  Object.defineProperty(User, "findOne", {
    configurable: true, writable: true,
    value: async (filter: Record<string, unknown>) => {
      filters.push(filter);
      return filters.length === 1 ? null : account;
    },
  });

  await loginWithGoogle({ idToken: "signed-google-id-token" });

  assert.deepEqual(filters, [{ googleId: GOOGLE_ID }, { email: EMAIL }]);
  assert.equal(account.googleId, GOOGLE_ID);
  assert.deepEqual(account.authProviders, ["local", "google"]);
});

test("logs in an existing Google ID account without creating or relinking it", async () => {
  configure();
  mockGoogle(verifiedPayload());
  const account = fakeUser({ googleId: GOOGLE_ID, authProviders: ["google"] });
  let filter: Record<string, unknown> | undefined;
  Object.defineProperty(User, "findOne", {
    configurable: true, writable: true,
    value: async (query: Record<string, unknown>) => { filter = query; return account; },
  });

  const result = await loginWithGoogle({ idToken: "signed-google-id-token" });

  assert.deepEqual(filter, { googleId: GOOGLE_ID });
  assert.equal(result.user.id, USER_ID);
  assert.equal(jwt.verify(result.accessToken, JWT_SECRET) && true, true);
});

test("rejects an invalid Google ID token", async () => {
  configure();
  mockGoogle(undefined, new Error("bad token"));

  await assert.rejects(loginWithGoogle({ idToken: "invalid" }), InvalidGoogleTokenError);
});

test("rejects Google claims without a verified email", async () => {
  configure();
  mockGoogle(verifiedPayload({ email_verified: false }));

  await assert.rejects(loginWithGoogle({ idToken: "signed-token" }), GoogleEmailUnverifiedError);
});

test("rejects a matching email account that has not verified its email", async () => {
  configure();
  mockGoogle(verifiedPayload());
  let calls = 0;
  Object.defineProperty(User, "findOne", {
    configurable: true, writable: true,
    value: async () => ++calls === 1 ? null : fakeUser({ emailVerified: false }),
  });

  await assert.rejects(loginWithGoogle({ idToken: "signed-token" }), GoogleEmailUnverifiedError);
});

test("rejects missing Google client ID configuration", async () => {
  delete process.env.GOOGLE_CLIENT_ID;

  await assert.rejects(loginWithGoogle({ idToken: "signed-token" }), GoogleAuthConfigurationError);
});
