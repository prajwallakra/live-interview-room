import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import type { Request, Response } from "express";
import { afterEach, test } from "node:test";

import { requireAuth } from "../../src/shared/middleware/auth.middleware.js";

const TEST_SECRET = "jwt-middleware-test-secret-that-is-at-least-32-bytes";
const USER_ID = "65f012345678901234567890";
const originalJwtSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalJwtSecret;
});

const runMiddleware = (authorization?: string): {
  statusCode: number;
  body: unknown;
  nextCalled: boolean;
  request: Request;
} => {
  process.env.JWT_SECRET = TEST_SECRET;
  let statusCode = 200;
  let body: unknown;
  let nextCalled = false;
  const request = { headers: { authorization } } as Request;
  const response = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as unknown as Response;

  requireAuth(request, response, () => {
    nextCalled = true;
  });

  return { statusCode, body, nextCalled, request };
};

test("accepts a valid Bearer token and attaches the subject to the request", () => {
  const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, {
    expiresIn: "5m",
    algorithm: "HS256",
  });

  const result = runMiddleware(`Bearer ${token}`);

  assert.equal(result.statusCode, 200);
  assert.equal(result.nextCalled, true);
  assert.equal(result.request.authUserId, USER_ID);
});

test("returns 401 when the Authorization header is missing", () => {
  const result = runMiddleware();

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("returns 401 for a malformed Authorization header", () => {
  const result = runMiddleware("Basic abc123");

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("returns 401 for an invalid JWT", () => {
  const result = runMiddleware("Bearer invalid.token.value");

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("returns 401 for an expired JWT", () => {
  const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, {
    expiresIn: -1,
    algorithm: "HS256",
  });
  const result = runMiddleware(`Bearer ${token}`);

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("returns 401 when a validly signed token has an invalid subject", () => {
  const token = jwt.sign({ sub: "not-a-user-id" }, TEST_SECRET, {
    expiresIn: "5m",
    algorithm: "HS256",
  });
  const result = runMiddleware(`Bearer ${token}`);

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});
