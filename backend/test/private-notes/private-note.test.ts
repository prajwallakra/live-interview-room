import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import cors from "cors";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose, { Types } from "mongoose";
import { io } from "socket.io-client";
import * as Y from "yjs";
import admissionRoutes from "../../src/modules/candidate-joining/routes/admission.routes.js";
import { reserveCandidate } from "../../src/modules/candidate-joining/services/admission.js";
import { attachRooms } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import routes from "../../src/modules/interview-management/routes/interview.routes.js";
import { createInterview, transitionInterview } from "../../src/modules/interview-management/services/interview.service.js";
import { flushDocuments } from "../../src/modules/live-collaboration/sockets/document.socket.js";
import { noteBodyError } from "../../src/modules/private-notes/controllers/private-note.controller.js";
import { interviewClock } from "../../src/modules/interview-timer/utils/deadline.js";
import PrivateNote, { MAX_CREATIONS } from "../../src/modules/private-notes/models/private-note.model.js";

const port = process.env.TEST_MONGO_PORT;
test("private notes HTTP and room isolation", {
  skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port",
  timeout: 30_000,
}, async (t) => {
  assert.match(port!, /^\d{1,5}$/);
  const secret = randomBytes(32).toString("hex");
  process.env.JWT_SECRET = secret;
  const owner = new Types.ObjectId().toString();
  const sign = (sub: string, expiresIn = 600) => jwt.sign({ sub }, secret, { expiresIn });
  const token = sign(owner);
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/notes_test_" + new Types.ObjectId());
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use("/api/interviews/:id/notes", noteBodyError);
  app.use("/api/interviews", routes);
  app.use("/api/invites", admissionRoutes);
  const server = createServer(app);
  const rooms = attachRooms(server);
  app.locals.rooms = rooms;
  t.after(async () => {
    await rooms.close();
    await flushDocuments(rooms);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([Interview.init(), PrivateNote.init()]);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port;
  const endpoint = (id: string) => url + "/api/interviews/" + id + "/notes";
  const create = () => createInterview(owner, {
    title: "Private notes", problemStatement: "Queue", programmingLanguage: "Go", durationMinutes: 45,
  });
  async function live() {
    const item = await create();
    const invitation = item.invitationLink.split("/").pop()!;
    const guestToken = randomBytes(32).toString("base64url");
    assert.ok(await reserveCandidate(invitation, "Alex", undefined, guestToken));
    await transitionInterview(owner, item.id, "start");
    return { id: item.id, invitation, guestToken };
  }
  async function request(id: string, method = "GET", version?: string, body?: unknown, auth = token, entry?: string) {
    const response = await fetch(endpoint(id) + (entry ? "/" + entry : ""), {
      method,
      headers: {
        ...(auth && { Authorization: "Bearer " + auth }),
        ...(version === "*" ? { "If-None-Match": "*" } : version && { "If-Match": version }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const json = await response.json();
    assert.equal(json.success, response.ok);
    if (json.data?.version) {
      assert.deepEqual(Object.keys(json.data).sort(), ["entries", "version"]);
      for (const item of json.data.entries)
        assert.deepEqual(Object.keys(item).sort(), ["content", "createdAt", "id", "phase", "remainingMs", "updatedAt"]);
      assert.equal(response.headers.get("etag"), json.data.version);
      assert.match(json.data.version, /^"[a-f0-9]{24}:\d+"$/);
    }
    if (!response.ok) assert.deepEqual(Object.keys(json).sort(), ["message", "success"]);
    if (response.status === 503) {
      assert.equal(response.headers.get("retry-after"), "2");
      assert.equal(response.headers.get("access-control-expose-headers"), "Retry-After");
    }
    return { status: response.status, data: json.data };
  }
  const post = (id: string, content: string, version = "*", requestId = randomUUID()) =>
    request(id, "POST", version, { content, requestId });
  const edit = (id: string, entry: string, content: string, version: string) =>
    request(id, "PUT", version, { content }, token, entry);
  const remove = (id: string, entry: string, version: string) =>
    request(id, "DELETE", version, undefined, token, entry);

  for (const state of ["live", "ended"]) {
    await t.test(state + " owner creates, retrieves, edits and deletes individual entries", async () => {
      const { id } = await live();
      if (state === "ended") await Interview.updateOne({ _id: id }, { status: state });
      assert.deepEqual((await request(id)).data, { entries: [], version: null });
      const content = "  First line\n🌱 <plain text>  ";
      const saved = await post(id, content);
      assert.equal(saved.status, 201);
      const first = saved.data.entries[0];
      assert.equal(first.content, content);
      assert.equal(first.phase, state);
      assert.ok(state === "live" ? first.remainingMs > 0 : first.remainingMs === null);
      assert.deepEqual((await request(id)).data, saved.data);
      const added = (await post(id, "second", saved.data.version)).data;
      const cleared = await edit(id, first.id, "", added.version);
      assert.equal(cleared.status, 200);
      assert.deepEqual(cleared.data.entries[0], { ...first, content: "", updatedAt: cleared.data.entries[0].updatedAt });
      assert.deepEqual(cleared.data.entries[1], added.entries[1]);
      assert.notEqual(cleared.data.version, added.version);
      assert.equal((await remove(id, first.id, added.version)).status, 412);
      const deleted = await remove(id, first.id, cleared.data.version);
      assert.equal(deleted.status, 200);
      assert.deepEqual(deleted.data.entries, [added.entries[1]]);
      assert.equal((await edit(id, first.id, "stale", deleted.data.version)).status, 412);
      assert.equal((await request(id, "PUT", deleted.data.version, { content })).status, 405);
      assert.equal((await request(id, "DELETE", deleted.data.version)).status, 405);
      assert.deepEqual((await request(id)).data, deleted.data);
    });
  }

  await t.test("lost responses, concurrent UUID retries and deletion never recreate entries", async () => {
    const { id } = await live();
    const key = randomUUID();
    const retry = (tag = "*") => post(id, "first", tag, key);
    const results = await Promise.all([retry(), retry(), retry()]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 201]);
    const first = results[0]!.data;
    assert.deepEqual((await retry()).data, first);
    const after = (await remove(id, first.entries[0].id, first.version)).data;
    assert.deepEqual(after.entries, []);
    assert.ok(after.version);
    assert.equal((await retry()).status, 412);
    assert.equal((await retry(after.version)).status, 412);
    const next = await post(id, "second", after.version);
    assert.equal(next.status, 201);
    assert.equal((await retry(next.data.version)).status, 412);
    assert.deepEqual((await request(id)).data, next.data);
    const raw = await PrivateNote.findOne({ interviewId: id }).lean();
    assert.deepEqual(raw?.deletedRequestIds, [key]);
    assert.ok(!JSON.stringify(raw).includes('"first"'));
  });

  await t.test("creation limit retains consumed IDs while allowing reads, edits and deletion", async () => {
    const { id } = await live();
    const retired = Array.from({ length: MAX_CREATIONS - 1 }, () => randomUUID());
    await PrivateNote.create({ interviewId: id, interviewerId: owner, entries: [], deletedRequestIds: retired });
    const tag = (await request(id)).data.version;
    const last = (await post(id, "last", tag)).data;
    const entry = last.entries[0].id;
    assert.equal((await post(id, "overflow", last.version)).status, 413);
    const edited = await edit(id, entry, "updated", last.version);
    const empty = (await remove(id, entry, edited.data.version)).data;
    assert.deepEqual(empty.entries, []);
    assert.equal((await post(id, "overflow", empty.version)).status, 413);
    assert.equal((await post(id, "old", empty.version, retired[0]!)).status, 412);
    assert.deepEqual((await request(id)).data, empty);
  });

  await t.test("unreliable live timer returns retryable 503 without committing a request ID", async t => {
    const { id } = await live();
    const key = randomUUID();
    let state = "uncertain";
    const clock = t.mock.method(interviewClock, "check", () => ({ state }));
    for (state of ["uncertain", "unavailable", "expired"]) {
      assert.equal((await post(id, "draft", "*", key)).status, 503);
      assert.equal(await PrivateNote.countDocuments({ interviewId: id }), 0);
    }
    clock.mock.restore();
    assert.equal((await post(id, "draft", "*", key)).status, 201);
  });

  await t.test("a live capture interrupted by manual termination cannot record a stale timestamp", async t => {
    const { id } = await live();
    await interviewClock.refresh();
    const key = randomUUID();
    const refresh = t.mock.method(interviewClock, "refreshIfNeeded", async () => {
      await Interview.updateOne({ _id: id }, { status: "ended", $currentDate: { endedAt: true } });
      return true;
    });
    assert.equal((await post(id, "pending", "*", key)).status, 503);
    assert.equal(await PrivateNote.countDocuments({ interviewId: id }), 0);
    refresh.mock.restore();
    const after = await post(id, "pending", "*", key);
    assert.equal(after.status, 201);
    assert.equal(after.data.entries[0].phase, "ended");
    assert.equal(after.data.entries[0].remainingMs, null);
  });

  await t.test("legacy reads are lazy and first edit or delete converts safely", async () => {
    for (const method of ["PUT", "DELETE"]) {
      const { id } = await live();
      const old = await PrivateNote.create({ interviewId: id, interviewerId: owner, content: "legacy" });
      const before = (await request(id)).data;
      assert.deepEqual(before.entries, [{ id: String(old._id), content: "legacy", phase: "legacy",
        createdAt: old.createdAt.toISOString(), updatedAt: old.updatedAt.toISOString(), remainingMs: null }]);
      assert.equal((await PrivateNote.findById(old._id))?.entries, undefined);
      const result = await request(id, method, before.version, method === "PUT" ? { content: "edited" } : undefined,
        token, before.entries[0].id);
      assert.equal(result.status, 200);
      if (method === "DELETE") assert.deepEqual(result.data.entries, []);
      else {
        assert.equal(result.data.entries[0].content, "edited");
        assert.equal(result.data.entries[0].createdAt, before.entries[0].createdAt);
      }
      assert.equal((await PrivateNote.findById(old._id))?.content, undefined);
    }
  });

  await t.test("content bounds, strict input, safe parser errors and preconditions", async () => {
    const { id } = await live();
    const max = "🌱".repeat(5000);
    for (const body of [{ content: max + "x" }, { content: null }, { content: 7 },
      { content: { $gt: "" } }, { content: "x", interviewerId: owner }, { content: "x", __v: 1 }])
      assert.equal((await request(id, "POST", "*", { requestId: randomUUID(), ...body })).status, 400);
    assert.equal((await request(id, "POST", undefined, { content: "x" })).status, 428);
    for (const extra of [{ remainingMs: 5 }, { createdAt: new Date() }, { phase: "ended" }])
      assert.equal((await request(id, "POST", "*", { content: "x", requestId: randomUUID(), ...extra })).status, 400);
    assert.equal((await post(id, "x", "invalid")).status, 400);
    for (const body of ['{"content": PRIVATE_SENTINEL}', JSON.stringify({ content: "x".repeat(110000) })]) {
      const r = await fetch(endpoint(id), {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body,
      });
      assert.equal(r.status, body.length > 100000 ? 413 : 400);
      assert.doesNotMatch(await r.text(), /PRIVATE_SENTINEL/);
    }
    const result = await post(id, max);
    const entry = result.data.entries[0].id;
    assert.equal(result.data.entries[0].content, max);
    assert.equal((await request(id, "DELETE", undefined, undefined, token, entry)).status, 428);
    assert.equal((await remove(id, entry, "*")).status, 400);
    assert.equal((await request(id, "DELETE", result.data.version, {}, token, entry)).status, 400);
    assert.equal((await edit(id, entry, max + "x", result.data.version)).status, 400);
    assert.equal((await edit(id, "bad", "test", result.data.version)).status, 404);
    assert.equal((await post(id, max + "x", result.data.version)).status, 400);
    await assert.rejects(new PrivateNote({ interviewId: id, interviewerId: owner, content: max + "x" }).validate());
    const both = await fetch(endpoint(id), {
      method: "POST", headers: { Authorization: "Bearer " + token, "If-Match": result.data.version,
        "If-None-Match": "*", "Content-Type": "application/json" }, body: JSON.stringify({ content: "x", requestId: randomUUID() }),
    });
    assert.equal(both.status, 400);
  });

  await t.test("authorization and parent eligibility on every operation", async () => {
    const { id, guestToken } = await live();
    const other = sign(String(new Types.ObjectId()));
    const { version, entries } = (await post(id, "owner only")).data;
    const scheduled = await create();
    const cancelled = await create();
    await Interview.updateOne({ _id: cancelled.id }, { status: "cancelled" });
    const deleted = await live();
    await Interview.updateOne({ _id: deleted.id }, { status: "ended", deletedAt: new Date() });
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      const attempt = (target: string, auth = token) =>
        request(target, method, method === "GET" ? undefined : version,
          method === "POST" ? { content: "new", requestId: randomUUID() } :
          method === "PUT" ? { content: "overwrite" } : undefined, auth,
          method === "PUT" || method === "DELETE" ? entries[0].id : undefined);
      for (const auth of ["", "invalid", sign(owner, -1), guestToken])
        assert.equal((await attempt(id, auth)).status, 401);
      assert.equal((await attempt(id, other)).status, 404);
      for (const target of ["invalid", String(new Types.ObjectId()), deleted.id])
        assert.equal((await attempt(target)).status, 404);
      for (const target of [scheduled.id, cancelled.id]) assert.equal((await attempt(target)).status, 409);
    }
    assert.equal((await request(id)).data.entries[0].content, "owner only");
    const second = await live();
    assert.equal((await post(second.id, "x", version)).status, 412);
    assert.equal((await request(second.id)).data.version, null);
  });

  await t.test("guest and foreign tokens cannot create or access ended notes", async () => {
    const { id, guestToken } = await live();
    const foreign = sign(String(new Types.ObjectId()));
    for (const [auth, status] of [[guestToken, 401], [foreign, 404]] as const)
      assert.equal((await request(id, "POST", "*", { content: "denied", requestId: randomUUID() }, auth)).status, status);
    assert.equal(await PrivateNote.countDocuments({ interviewId: id }), 0);

    const { data } = await post(id, "owner");
    await Interview.updateOne({ _id: id }, { status: "ended", $unset: { guestHash: 1 } });
    for (const [auth, status] of [[guestToken, 401], [foreign, 404]] as const) {
      assert.equal((await request(id, "GET", undefined, undefined, auth)).status, status);
      assert.equal((await request(id, "PUT", data.version, { content: "denied" }, auth, data.entries[0].id)).status, status);
      assert.equal((await request(id, "DELETE", data.version, undefined, auth, data.entries[0].id)).status, status);
    }
    assert.deepEqual((await request(id)).data, data);
  });

  await t.test("database errors do not echo or log private content", async (t) => {
    const { id } = await live();
    const marker = randomBytes(16).toString("hex");
    const logs = (["error", "warn", "log", "info"] as const).map((method) =>
      t.mock.method(console, method, () => {}),
    );
    t.mock.method(PrivateNote, "create", async () => { throw new Error(marker); });
    const response = await fetch(endpoint(id), {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "If-None-Match": "*" },
      body: JSON.stringify({ content: marker, requestId: randomUUID() }),
    });
    assert.equal(response.status, 500);
    assert.equal((await response.text()).includes(marker), false);
    for (const log of logs)
      assert.ok(log.mock.calls.every((call) => !call.arguments.some((value) => String(value).includes(marker))));
  });

  await t.test("atomic create, replace and delete races have one winner", async () => {
    const { id } = await live();
    const race = async (...attempts: ReturnType<typeof request>[]) =>
      (await Promise.all(attempts)).map((result) => result.status).sort();
    assert.deepEqual(await race(post(id, "first"), post(id, "second")), [201, 412]);
    assert.equal(await PrivateNote.countDocuments({ interviewId: id }), 1);
    const first = (await request(id)).data;
    const entry = first.entries[0].id;
    assert.deepEqual(await race(edit(id, entry, "a", first.version), edit(id, entry, "b", first.version)), [200, 412]);
    const next = (await request(id)).data.version;
    assert.deepEqual(await race(edit(id, entry, "c", next), remove(id, entry, next)), [200, 412]);
    assert.equal((await edit(id, entry, "stale", next)).status, 412);
  });

  await t.test("candidate recovery, room events, code and interview DTOs exclude notes", async () => {
    const { id, invitation, guestToken } = await live();
    const marker = "PRIVATE_" + randomBytes(12).toString("hex");
    const saved = await post(id, marker);
    assert.equal(saved.status, 201);
    const clean = (value: unknown) => {
      const text = JSON.stringify(value);
      assert.ok(!text.includes(marker));
      assert.doesNotMatch(text, /privateNotes?|notesUpdatedAt|notesVersion/i);
    };
    clean(await Interview.collection.findOne({ _id: new Types.ObjectId(id) }));
    for (const path of ["", "/" + id]) {
      const r = await fetch(url + "/api/interviews" + path, { headers: { Authorization: "Bearer " + token } });
      assert.equal(r.status, 200);
      clean(await r.json());
    }
    for (const [path, body] of [
      ["resolve", { token: invitation }], ["join", { token: invitation, guestToken, recover: true }],
    ] as const) {
      const r = await fetch(url + "/api/invites/" + path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      assert.equal(r.status, path === "resolve" ? 410 : 200);
      clean(await r.json());
    }
    const socket = io(url, { auth: { interviewId: id, guestToken }, transports: ["websocket"], reconnection: false });
    const events: unknown[] = [];
    socket.onAny((name, payload) => events.push([name, payload]));
    const doc = new Y.Doc();
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("connect_error", reject);
        socket.once("room:joined", () => resolve());
      });
      assert.equal((await edit(id, saved.data.entries[0].id, marker + " updated", saved.data.version)).status, 200);
      const sync = await socket.timeout(3000).emitWithAck("doc:sync", { stateVector: Y.encodeStateVector(doc) });
      assert.ok(sync.ok);
      Y.applyUpdate(doc, sync.update);
      clean(doc.getText("code").toString());
      assert.deepEqual([...doc.share.keys()], ["code"]);
      clean(events);
    } finally {
      socket.disconnect();
      doc.destroy();
    }
  });

  await t.test("browser preflight allows write conditions", async () => {
    const headers = "authorization,content-type,if-match,if-none-match";
    const response = await fetch(endpoint(String(new Types.ObjectId())), {
      method: "OPTIONS", headers: { Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": headers },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-headers"), headers);
  });
});
