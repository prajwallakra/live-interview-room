import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { Request, Response } from "express";
import { Types } from "mongoose";

import User from "../../src/modules/authentication/models/user.model.js";
import Otp from "../../src/modules/authentication/models/otp.model.js";
import authRoutes from "../../src/modules/authentication/routes/auth.routes.js";

interface Result {
  status: number;
  body: {
    success: boolean;
    data?: { accessToken?: string; user?: object };
    retryAfterSeconds?: number;
  };
}

// Exercise the actual Express router without opening a network port.
function request(path: string, body: object, token?: string): Promise<Result> {
  return new Promise((resolve, reject) => {
    const req = {
      method: path === "/me" ? "GET" : "POST",
      url: path,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      query: { userId: new Types.ObjectId().toString() },
      body,
    } as Request;
    let status = 200;
    const res = {
      status(code: number) { status = code; return this; },
      json(payload: Result["body"]) { resolve({ status, body: payload }); },
    } as unknown as Response;
    authRoutes(req, res, error => reject(error ?? new Error("Route not handled")));
  });
}

test("registration recovers from delivery failure, verifies email and opens the current profile", async t => {
  const secret = () => randomBytes(32).toString("hex");
  const config = {
    JWT_SECRET: secret(), JWT_EXPIRES_IN: "15m", OTP_SECRET: secret(),
    EMAIL_PROVIDER: "brevo", BREVO_API_KEY: secret(), BREVO_SENDER_EMAIL: "sender@example.com",
  };
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }

  const email = "interviewer@example.com";
  const password = secret();
  let user: { _id: Types.ObjectId; email: string; emailVerified: boolean };
  let record: { _id: Types.ObjectId; otpHash: string; consumedAt?: Date } | null = null;
  let delivered = "";
  let sends = 0;

  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    const message = JSON.parse(String(options.body));
    assert.equal(message.to[0].email, email);
    if (++sends === 1) return new Response(null, { status: 503 });
    delivered = message.textContent.match(/\b\d{6}\b/)?.[0] ?? "";
    return new Response(null, { status: 201 });
  });

  t.mock.method(User.collection, "insertOne", async doc => {
    user = doc;
    return { acknowledged: true, insertedId: doc._id };
  });
  t.mock.method(User.collection, "findOne", async filter =>
    filter.email === email || user._id.equals(filter._id) ? { ...user } : null);
  t.mock.method(User.collection, "updateOne", async (filter, update) => {
    assert.ok(user._id.equals(filter._id));
    user.emailVerified = update.$set.emailVerified;
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(Otp.collection, "findOne", async () => record && { ...record });
  t.mock.method(Otp.collection, "deleteOne", async filter => {
    if (record && filter.otpHash === record.otpHash) record = null;
    return { deletedCount: 1 };
  });
  t.mock.method(Otp.collection, "findOneAndUpdate", async (filter, update, options) => {
    if (options.upsert) {
      if (record && filter.$or) throw Object.assign(new Error("Duplicate"), { code: 11000 });
      record = { ...update.$setOnInsert, ...update.$set, _id: new Types.ObjectId() };
    } else {
      if (!record || record.consumedAt || record.otpHash !== filter.otpHash) return null;
      record.consumedAt = update.$set.consumedAt;
    }
    return record;
  });

  assert.equal((await request("/register", { name: "Alex", email, password })).status, 503);
  assert.equal(record, null);
  assert.equal((await request("/login", { email, password })).status, 403);
  const resent = await request("/resend-otp", { email });
  assert.equal(resent.status, 200);
  assert.ok(delivered.length === 6 && !JSON.stringify(resent.body).includes(delivered));
  const cooldown = await request("/resend-otp", { email });
  assert.equal(cooldown.status, 429);
  assert.ok(cooldown.body.retryAfterSeconds);
  assert.equal(sends, 2);

  assert.equal((await request("/verify-otp", { email, otp: delivered })).status, 200);
  const login = await request("/login", { email, password });
  assert.equal(login.status, 200);
  const token = login.body.data?.accessToken;
  assert.ok(token);
  const profile = await request("/me", { userId: new Types.ObjectId().toString() }, token);
  assert.equal(profile.status, 200);
  assert.deepEqual(profile.body.data, login.body.data?.user);
  assert.deepEqual(Object.keys(profile.body.data ?? {}).sort(), ["email", "emailVerified", "id", "name"]);
  assert.equal((await request("/me", {})).status, 401);
});
