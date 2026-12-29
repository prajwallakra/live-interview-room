import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose, { Types } from "mongoose";
import { reserveCandidate } from "../../src/modules/candidate-joining/services/admission.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import routes from "../../src/modules/interview-management/routes/interview.routes.js";
import { createInterview, transitionInterview } from "../../src/modules/interview-management/services/interview.service.js";

const port = process.env.TEST_MONGO_PORT;
test("problem statement edits require the owner and cannot cross start", { skip: !port }, async t => {
  assert.match(port!, /^\d{1,5}$/);
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/question_" + new Types.ObjectId());
  const app = express();
  app.use(express.json());
  app.use("/api/interviews", routes);
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const secret = randomBytes(32).toString("hex");
  process.env.JWT_SECRET = secret;
  const owner = new Types.ObjectId().toString();
  const token = jwt.sign({ sub: owner }, secret, { expiresIn: 300 });
  const guest = randomBytes(32).toString("base64url");
  const item = await createInterview(owner, {
    title: "Question", durationMinutes: 30, programmingLanguage: "Go", problemStatement: "Initial",
  });
  assert.ok(await reserveCandidate(item.invitationLink.split("/").pop()!, "Alex", undefined, guest));
  const patch = (problemStatement: unknown, auth = token) =>
    fetch("http://127.0.0.1:" + addr.port + "/api/interviews/" + item.id + "/problem-statement", {
      method: "PATCH",
      headers: { Authorization: "Bearer " + auth, "Content-Type": "application/json" },
      body: JSON.stringify({ problemStatement }),
    });
  assert.equal((await patch("Other", guest)).status, 401);
  assert.equal((await patch("Other", jwt.sign({ sub: new Types.ObjectId().toString() }, secret))).status, 404);
  for (const invalid of ["   ", "x".repeat(10001), null, 5]) assert.equal((await patch(invalid)).status, 400);
  const saved = await patch(" Question\n  Example ");
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).data, { problemStatement: "Question\n  Example" });
  const [live, racing] = await Promise.all([transitionInterview(owner, item.id, "start"), patch("Revised")]);
  assert.ok([200, 409].includes(racing.status));
  assert.equal(live.problemStatement, racing.ok ? "Revised" : "Question\n  Example");
  assert.equal((await patch("Late")).status, 409);
  await Interview.updateOne({ _id: item.id }, { status: "ended", endedAt: new Date() });
  assert.equal((await patch("After")).status, 409);
  assert.equal((await Interview.findById(item.id).orFail()).problemStatement, live.problemStatement);
  await Interview.updateOne({ _id: item.id }, { deletedAt: new Date() });
  assert.equal((await patch("Deleted")).status, 404);
});
