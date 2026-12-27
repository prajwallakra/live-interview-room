import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { afterEach, test } from "node:test";

import User from "../../src/modules/authentication/models/user.model.js";
import {
  EmailNotVerifiedError,
  InvalidCredentialsError,
  loginUser,
} from "../../src/modules/authentication/services/auth.service.js";

const TEST_SECRET = "jwt-test-secret-that-is-at-least-32-bytes-long";
const EMAIL = "interviewer@example.com";
const PASSWORD = "correct-horse-battery-staple";
const USER_ID = "65f012345678901234567890";

const originalJwtSecret = process.env.JWT_SECRET;
const originalJwtExpiresIn = process.env.JWT_EXPIRES_IN;
const originalFindOne = User.findOne;

afterEach(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
  if (originalJwtExpiresIn === undefined) delete process.env.JWT_EXPIRES_IN;
  else process.env.JWT_EXPIRES_IN = originalJwtExpiresIn;
  Object.defineProperty(User, "findOne", {
    configurable: true,
    writable: true,
    value: originalFindOne,
  });
});

interface FakeUser {
  _id: { toString: () => string };
  name: string;
  email: string;
  passwordHash?: string;
  emailVerified: boolean;
}

const createUser = async (overrides: Partial<FakeUser> = {}): Promise<FakeUser> => ({
  _id: { toString: () => USER_ID },
  name: "Interview Admin",
  email: EMAIL,
  passwordHash: await bcrypt.hash(PASSWORD, 4),
  emailVerified: true,
  ...overrides,
});

const mockFindOne = (
  user: FakeUser | null,
  onSelect?: (selection: string) => void,
  onFilter?: (filter: Record<string, unknown>) => void,
): void => {
  Object.defineProperty(User, "findOne", {
    configurable: true,
    writable: true,
    value: (filter: Record<string, unknown>) => {
      onFilter?.(filter);
      return {
        select: async (selection: string) => {
          onSelect?.(selection);
          return user;
        },
      };
    },
  });
};

const configureJwt = (): void => {
  process.env.JWT_SECRET = TEST_SECRET;
  process.env.JWT_EXPIRES_IN = "15m";
};

test("logs in with normalized email, selects passwordHash, and returns a verifiable JWT", async () => {
  configureJwt();
  const user = await createUser();
  let selection = "";
  let queriedEmail: unknown;
  mockFindOne(
    user,
    (fields) => {
      selection = fields;
    },
    (filter) => {
      queriedEmail = filter.email;
    },
  );

  const result = await loginUser({ email: `  ${EMAIL.toUpperCase()} `, password: PASSWORD });
  const payload = jwt.verify(result.accessToken, TEST_SECRET);

  assert.equal(selection, "+passwordHash");
  assert.equal(queriedEmail, EMAIL);
  assert.equal(result.user.id, USER_ID);
  assert.equal(result.user.emailVerified, true);
  assert.equal("passwordHash" in result.user, false);
  assert.equal(typeof payload, "object");
  assert.equal((payload as jwt.JwtPayload).sub, USER_ID);
});

test("rejects an incorrect password with the generic credentials error", async () => {
  configureJwt();
  mockFindOne(await createUser());

  await assert.rejects(
    loginUser({ email: EMAIL, password: "incorrect-password" }),
    InvalidCredentialsError,
  );
});

test("rejects an unknown email with the generic credentials error", async () => {
  configureJwt();
  mockFindOne(null);

  await assert.rejects(
    loginUser({ email: EMAIL, password: PASSWORD }),
    InvalidCredentialsError,
  );
});

test("rejects a correct password for an unverified email without issuing a token", async () => {
  configureJwt();
  mockFindOne(await createUser({ emailVerified: false }));

  await assert.rejects(
    loginUser({ email: EMAIL, password: PASSWORD }),
    EmailNotVerifiedError,
  );
});
