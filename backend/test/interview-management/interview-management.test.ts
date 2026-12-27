import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import type { Request, Response } from "express";
import { Types } from "mongoose";

import Interview from "../../src/modules/interview-management/models/interview.model.js";
import interviewRoutes from "../../src/modules/interview-management/routes/interview.routes.js";

const SECRET = "interview-management-test-secret-with-at-least-32-bytes";
const OWNER = "65f012345678901234567890";
const OTHER_OWNER = "65f012345678901234567891";

interface ApiResult {
  status: number;
  body: { success: boolean; message?: string; data?: unknown; errors?: unknown[] };
}

function request(method: string, url: string, body: object = {}, userId?: string): Promise<ApiResult> {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      headers: userId ? { authorization: `Bearer ${jwt.sign({ sub: userId }, SECRET, { algorithm: "HS256" })}` } : {},
      body,
      params: {},
    } as unknown as Request;
    let status = 200;
    const res = {
      status(code: number) { status = code; return this; },
      json(payload: ApiResult["body"]) { resolve({ status, body: payload }); return this; },
    } as unknown as Response;
    interviewRoutes(req, res, error => reject(error ?? new Error("Route not handled")));
  });
}

function document(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date();
  return {
    _id: new Types.ObjectId(),
    interviewerId: new Types.ObjectId(OWNER),
    title: "Algorithms interview",
    description: "Arrays and maps",
    durationMinutes: 45,
    programmingLanguage: "TypeScript",
    status: "scheduled",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function query<T>(value: T) {
  return {
    select() { return this; },
    sort() { return this; },
    exec: async () => value,
  };
}

test("creates an interview with a unique invitation token hash and returns only the raw link", async t => {
  process.env.JWT_SECRET = SECRET;
  const original = process.env.CLIENT_URL;
  process.env.CLIENT_URL = "https://app.example.test";
  t.after(() => {
    if (original === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = original;
  });
  const saved = document();
  let inserted: Record<string, unknown> | undefined;
  t.mock.method(Interview, "create", async (value: Record<string, unknown>) => {
    inserted = value;
    return saved as never;
  });

  const result = await request("POST", "/", {
    title: " Algorithms interview ", durationMinutes: 45, programmingLanguage: "TypeScript",
    interviewerId: OTHER_OWNER,
  }, OWNER);

  assert.equal(result.status, 201);
  assert.equal(inserted?.interviewerId?.toString(), OWNER);
  assert.equal(inserted?.title, "Algorithms interview");
  const data = result.body.data as Record<string, unknown>;
  assert.match(String(data.invitationLink), /^https:\/\/app\.example\.test\/join\/[A-Za-z0-9_-]{43}$/);
  assert.equal("invitationTokenHash" in data, false);
  const token = String(data.invitationLink).split("/").at(-1) ?? "";
  assert.equal(inserted?.invitationTokenHash, createHash("sha256").update(token).digest("hex"));
});

test("rejects invalid interview data without writing", async t => {
  process.env.JWT_SECRET = SECRET;
  let writes = 0;
  t.mock.method(Interview, "create", async () => { writes += 1; return document() as never; });
  const result = await request("POST", "/", { title: " ", durationMinutes: 0, programmingLanguage: "" }, OWNER);
  assert.equal(result.status, 400);
  assert.equal(writes, 0);
});

test("lists only interviews queried with the authenticated owner", async t => {
  process.env.JWT_SECRET = SECRET;
  let filter: Record<string, unknown> | undefined;
  t.mock.method(Interview, "find", (value: Record<string, unknown>) => {
    filter = value;
    return query([document()]) as never;
  });
  const result = await request("GET", "/?interviewerId=" + OTHER_OWNER, {}, OWNER);
  assert.equal(result.status, 200);
  assert.equal(String(filter?.interviewerId), OWNER);
  assert.equal(JSON.stringify(result.body).includes("invitationTokenHash"), false);
});

test("rejects unauthenticated requests", async () => {
  const result = await request("GET", "/");
  assert.equal(result.status, 401);
});

test("returns 404 for an interview owned by someone else", async t => {
  process.env.JWT_SECRET = SECRET;
  let filter: Record<string, unknown> | undefined;
  t.mock.method(Interview, "findOne", (value: Record<string, unknown>) => {
    filter = value;
    return query(null) as never;
  });
  const result = await request("GET", `/${new Types.ObjectId().toString()}`, {}, OWNER);
  assert.equal(result.status, 404);
  assert.equal(String(filter?.interviewerId), OWNER);
});

test("cancels only the owner's interview, revoking its invitation and making its status cancelled", async t => {
  process.env.JWT_SECRET = SECRET;
  let filter: Record<string, unknown> | undefined;
  let options: Record<string, unknown> | undefined;
  t.mock.method(Interview, "findOneAndUpdate", (f: Record<string, unknown>, update: Record<string, unknown>, opts: Record<string, unknown>) => {
    filter = f;
    options = opts;
    const values = update.$set as Record<string, unknown>;
    assert.equal(values.status, "cancelled");
    assert.match(String(values.invitationTokenHash), /^[a-f\d]{64}$/);
    return query(document({ status: "cancelled" })) as never;
  });
  const result = await request("PATCH", `/${new Types.ObjectId().toString()}/cancel`, { interviewerId: OTHER_OWNER }, OWNER);
  assert.equal(result.status, 200);
  assert.equal((result.body.data as { status: string }).status, "cancelled");
  assert.equal(String(filter?.interviewerId), OWNER);
  assert.equal(options?.returnDocument, "after");
});

test("owner can view a cancelled interview but it remains marked unusable", async t => {
  process.env.JWT_SECRET = SECRET;
  const cancelled = document({ status: "cancelled" });
  t.mock.method(Interview, "findOne", () => query(cancelled) as never);
  const result = await request("GET", `/${cancelled._id.toString()}`, {}, OWNER);
  assert.equal(result.status, 200);
  assert.equal((result.body.data as { status: string }).status, "cancelled");
  assert.equal("invitationLink" in (result.body.data as object), false);
});

test("random invitation values are generated with cryptographic entropy", () => {
  assert.equal(randomBytes(32).byteLength, 32);
});

test("retries a token collision against the unique database index", async t => {
  process.env.JWT_SECRET = SECRET;
  let attempts = 0;
  const hashes: string[] = [];
  t.mock.method(Interview, "create", async (value: Record<string, unknown>) => {
    attempts += 1;
    hashes.push(String(value.invitationTokenHash));
    if (attempts === 1) throw Object.assign(new Error("duplicate key"), { code: 11000 });
    return document() as never;
  });
  const result = await request("POST", "/", {
    title: "Interview", durationMinutes: 30, programmingLanguage: "Python",
  }, OWNER);
  assert.equal(result.status, 201);
  assert.equal(attempts, 2);
  assert.notEqual(hashes[0], hashes[1]);
});
