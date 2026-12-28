import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import mongoose, { Types } from "mongoose";
import express from "express";
import jwt from "jsonwebtoken";
import * as Y from "yjs";
import routes from "../../src/modules/interview-management/routes/interview.routes.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import { createInterview, transitionInterview } from "../../src/modules/interview-management/services/interview.service.js";
import { reserveCandidate } from "../../src/modules/candidate-joining/services/admission.js";
import { attachRooms } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import { timersFor } from "../../src/modules/interview-timer/services/timer.js";
import { openDocument, closeDocument, flushDocuments } from "../../src/modules/live-collaboration/sockets/document.socket.js";
import { saveDocument } from "../../src/modules/live-collaboration/services/snapshots.js";
import PrivateNote from "../../src/modules/private-notes/models/private-note.model.js";
import { decodeRecording } from "../../src/modules/session-replay/services/recording.js";

const port = process.env.TEST_MONGO_PORT;

test("replay persistence, lifecycle and owner API", { skip: !port, timeout: 30000 }, async t => {
  assert.match(port!, /^\d{1,5}$/);
  const secret = randomBytes(32).toString("hex");
  process.env.JWT_SECRET = secret;
  const owner = new Types.ObjectId().toString();
  const sign = (sub: string) => jwt.sign({ sub }, secret, { expiresIn: 300 });
  const guest = randomBytes(32).toString("base64url");
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/replay_" + new Types.ObjectId());
  const app = express();
  app.use("/api/interviews", routes);
  const server = createServer(app);
  const io = attachRooms(server);
  const timers = timersFor(io);
  t.after(async () => {
    await timers.stop();
    await io.close();
    await flushDocuments(io);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port + "/api/interviews/";
  async function read(id: string, expected: number, token = sign(owner)) {
    const res = await fetch(base + id + "/replay", { headers: token ? { Authorization: "Bearer " + token } : {} });
    assert.equal(res.status, expected);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    return (await res.json()).data;
  }
  async function start(token: string) {
    const item = await createInterview(owner, {
      title: "Replay", problemStatement: "Array", durationMinutes: 1, programmingLanguage: "Python",
    });
    assert.ok(await reserveCandidate(item.invitationLink.split("/").pop()!, "Alex", undefined, token));
    await transitionInterview(owner, item.id, "start");
    return item.id;
  }
  const id = await start(guest);
  await read(id, 409);
  const session = await openDocument(io, id);
  const client = new Y.Doc();
  const text = client.getText("code");
  Y.applyUpdate(client, session.document.snapshot());
  text.insert(0, "# 😀\n");
  assert.ok(session.document.apply(Y.encodeStateAsUpdate(client)));
  session.recording!.edit(session.document.code(), "candidate", 1);
  session.writer.changed();
  const revision = await session.writer.flush();
  const frame = { snapshotRevision: revision, codeSnapshot: session.document.snapshot(),
    programmingLanguage: session.language, replayData: session.recording!.frame(revision, text.toString(), session.language) };
  await saveDocument(id, frame); // retry an already committed frame
  await assert.rejects(saveDocument(id, { ...frame, replayData: Buffer.from("different") }));
  closeDocument(io, id);
  const restored = await openDocument(io, id);
  const vector = Y.encodeStateVector(client);
  text.delete(0, text.length);
  assert.ok(restored.document.apply(Y.encodeStateAsUpdate(client, vector)));
  restored.recording!.edit(restored.document.code(), "interviewer", 2);
  restored.writer.changed();
  await timers.end(owner, id);
  const final = await Interview.findById(id).select("+snapshotRevision +replayData +codeSnapshot").orFail();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, final.codeSnapshot!);
  const result = decodeRecording(final.replayData!, final.snapshotRevision!);
  assert.equal(result.code, doc.getText("code").toString());
  assert.equal(result.code, "");
  assert.equal(result.history.events.length, 2);
  client.destroy();
  doc.destroy();
  await PrivateNote.create({ interviewId: id, interviewerId: owner, content: "SECRET-NOTE" });
  await read(id, 401, "");
  await read(id, 401, guest);
  await read(id, 404, sign(new Types.ObjectId().toString()));
  await read(new Types.ObjectId().toString(), 404);
  const data = await read(id, 200);
  assert.equal(data.status, "complete");
  assert.doesNotMatch(JSON.stringify(data), /SECRET-NOTE|guestHash|invitationToken|socketId|codeSnapshot|digest|snapshotRevision/);
  assert.equal((await Interview.findById(id).orFail()).replayData, undefined);
  await Interview.updateOne({ _id: id }, { replayData: Buffer.from("invalid") });
  await read(id, 500);
  await Interview.updateOne({ _id: id }, { $unset: { replayData: 1 } });
  assert.equal((await read(id, 200)).status, "unavailable");
  await Interview.updateOne({ _id: id }, { deletedAt: new Date() });
  await read(id, 404);

  await t.test("a full recording does not block subsequent changes or final snapshot persistence", async () => {
    const capped = await start(randomBytes(32).toString("base64url"));
    const live = await openDocument(io, capped);
    const editor = new Y.Doc();
    Y.applyUpdate(editor, live.document.snapshot());
    const source = editor.getText("code");
    for (let i = 0; i < 46; i++) {
      let update!: Uint8Array;
      editor.once("update", bytes => { update = bytes; });
      editor.transact(() => {
        source.delete(0, source.length);
        source.insert(0, i === 45 ? "final after cap" : String(i % 10).repeat(50000));
      });
      assert.ok(live.document.apply(update));
      live.recording!.edit(live.document.code(), "candidate", i);
      live.writer.changed();
    }
    editor.destroy();
    await timers.end(owner, capped);
    const partial = await read(capped, 200);
    assert.equal(partial.status, "partial");
    assert.ok(partial.events.length > 0 && partial.events.length < 45);
    const saved = await Interview.findById(capped).select("+codeSnapshot").orFail();
    const finalDoc = new Y.Doc();
    Y.applyUpdate(finalDoc, saved.codeSnapshot!);
    assert.equal(finalDoc.getText("code").toString(), "final after cap");
    finalDoc.destroy();
  });

  const overdue = await start(randomBytes(32).toString("base64url"));
  await Interview.updateOne({ _id: overdue }, { startedAt: new Date(Date.now() - 65_000) });
  await timers.start();
  const auto = await read(overdue, 200);
  assert.equal(auto.status, "complete");
  assert.equal(auto.durationMs, 60_000);
  assert.deepEqual(auto.events, []);
});
