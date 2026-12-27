import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose, { Types } from "mongoose";
import { io, type Socket } from "socket.io-client";
import { attachRooms, authorizeRoom } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import admissionRoutes from "../../src/modules/candidate-joining/routes/admission.routes.js";
import User from "../../src/modules/authentication/models/user.model.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import routes from "../../src/modules/interview-management/routes/interview.routes.js";
import { createInterview } from "../../src/modules/interview-management/services/interview.service.js";
import { hashToken } from "../../src/shared/utils/token.js";

const owner = new Types.ObjectId().toString();
const secret = randomBytes(32).toString("hex");
process.env.JWT_SECRET = secret;
const sign = (sub: string) => jwt.sign({ sub }, secret, { expiresIn: "10m" });

test("rejects invalid room credentials before querying MongoDB", async () => {
  for (const auth of [
    {},
    { accessToken: "bad" },
    { guestToken: "bad" },
    { accessToken: sign(owner), guestToken: randomBytes(32).toString("base64url") },
  ]) {
    await assert.rejects(authorizeRoom({ interviewId: owner, ...auth }));
  }
});

const port = process.env.TEST_MONGO_PORT;
test(
  "room admission with MongoDB and Socket.IO",
  {
    skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port",
    timeout: 30000,
  },
  async (t) => {
    assert.match(port!, /^[0-9]{1,5}$/);
    await mongoose.connect("mongodb://127.0.0.1:" + port + "/room_test_" + new Types.ObjectId());
    const app = express();
    app.use(express.json());
    app.use("/api/invites", admissionRoutes);
    app.use("/api/interviews", routes);
    const server = createServer(app);
    const rooms = attachRooms(server);
    app.locals.rooms = rooms;
    const sockets: Socket[] = [];
    t.after(async () => {
      sockets.forEach((socket) => socket.disconnect());
      await rooms.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await Interview.init();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = "http://127.0.0.1:" + address.port;
    const create = () =>
      createInterview(owner, {
        title: "Pairing",
        programmingLanguage: "JavaScript",
        durationMinutes: 45,
      });
    const join = (link: string, displayName = "Alex") =>
      fetch(url + "/api/invites/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, token: link.split("/").pop() }),
      });
    const cancel = (id: string) =>
      fetch(url + "/api/interviews/" + id + "/cancel", {
        method: "PATCH",
        headers: { Authorization: "Bearer " + sign(owner) },
      });
    function connect(auth: object) {
      const socket = io(url, { auth, forceNew: true, reconnection: false, transports: ["websocket"] });
      sockets.push(socket);
      return new Promise<Socket>((resolve, reject) => {
        socket.once("connect_error", reject);
        socket.once("room:joined", () => resolve(socket));
      });
    }

    await t.test(
      "owner dashboard pagination, status filters and private invitation delivery",
      async (t) => {
        const other = new Types.ObjectId().toString();
        await User.create({
          _id: owner,
          name: "Alex",
          email: "alex@example.test",
          authProviders: ["local"],
          emailVerified: true,
        });
        await User.create({
          _id: other,
          name: "Sam",
          email: "sam@example.test",
          authProviders: ["local"],
          emailVerified: true,
        });
        const details = {
          title: "Pairing",
          programmingLanguage: "Python",
          durationMinutes: 45,
          problemStatement: "Private exercise",
        };
        await createInterview(other, details);
        const item = await createInterview(owner, details);
        const token = item.invitationLink.split("/").pop()!;
        const realFetch = globalThis.fetch;
        const request = (path: string, body?: object, user = owner) =>
          realFetch(url + "/api/interviews" + path, {
            method: body ? "POST" : "GET",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + sign(user) },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
        await Promise.all(Array.from({ length: 6 }, create));
        const cancelled = await create();
        await cancel(cancelled.id);
        const second = await (await request("?page=2&status=scheduled")).json();
        assert.equal(second.data.items.length, 1);
        assert.deepEqual(second.data.counts, { all: 8, scheduled: 7, live: 0, ended: 0 });
        assert.equal((await request("?page=-1")).status, 400);
        assert.equal((await request("?status=invalid")).status, 400);
        assert.equal(
          (await (await request("/" + item.id)).json()).data.problemStatement,
          details.problemStatement,
        );
        const email = "candidate@example.test";
        const send = (id = item.id, value = token, user = owner) =>
          request("/" + id + "/send-invitation", { email, token: value }, user);
        process.env.BREVO_API_KEY = randomBytes(32).toString("hex");
        process.env.BREVO_SENDER_EMAIL = "test@example.test";
        const messages: { textContent: string; to: { email: string }[] }[] = [];
        t.mock.method(globalThis, "fetch", async (endpoint: string, options: RequestInit) => {
          if (endpoint.startsWith(url + "/")) return realFetch(endpoint, options);
          assert.equal(endpoint, "https://api.brevo.com/v3/smtp/email");
          messages.push(JSON.parse(String(options.body)));
          return new Response("provider details", { status: messages.length === 1 ? 503 : 201 });
        });
        assert.equal(
          (await request("/" + item.id + "/send-invitation", { email: "bad", token })).status,
          400,
        );
        assert.equal((await send(item.id, token, other)).status, 404);
        assert.equal((await send(item.id, randomBytes(32).toString("base64url"))).status, 404);
        assert.equal((await send(cancelled.id, cancelled.invitationLink.split("/").pop()!)).status, 404);
        const expired = await create();
        await Interview.updateOne({ _id: expired.id }, { invitationExpiresAt: new Date(0) });
        assert.equal((await send(expired.id, expired.invitationLink.split("/").pop()!)).status, 404);
        assert.equal(messages.length, 0);
        const failure = await send();
        assert.equal(failure.status, 503);
        assert.ok(!(await failure.text()).includes("provider details"));
        const responses = await Promise.all([send(), send()]);
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429]);
        assert.equal(messages.length, 2);
        assert.equal(messages[1]!.to[0]!.email, email);
        assert.ok(messages[1]!.textContent.includes(item.invitationLink));
        assert.ok(!messages[1]!.textContent.includes(details.problemStatement));
        assert.equal((await join(item.invitationLink)).status, 201);
        assert.equal((await send()).status, 404);
        const view = await (await request("/" + item.id)).json();
        assert.equal(view.data.candidateName, "Alex");
        assert.equal(view.data.invitationStatus, "consumed");
        assert.ok(!JSON.stringify(view).includes(token));
        assert.ok(!("guestHash" in view.data || "invitationTokenHash" in view.data));
      },
    );

    await t.test("invitation lookup is read-only, admission excludes the verified owner", async () => {
      const item = await create();
      const token = item.invitationLink.split("/").pop();
      const other = sign(new Types.ObjectId().toString());
      const request = (action: string, jwt?: string) =>
        fetch(url + "/api/invites/" + action, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
          },
          body: JSON.stringify({ token, ...(action === "join" ? { displayName: "Sam" } : {}) }),
        });
      assert.equal((await request("resolve", "bad")).status, 401);
      assert.equal(
        (await request("resolve", jwt.sign({ sub: owner }, secret, { expiresIn: -1 }))).status,
        401,
      );
      assert.deepEqual((await (await request("resolve", sign(owner))).json()).data, {
        role: "interviewer",
        interviewId: item.id,
      });
      for (const identity of [undefined, other]) {
        assert.deepEqual((await (await request("resolve", identity)).json()).data, {
          role: "candidate",
        });
      }
      assert.equal((await request("join", sign(owner))).status, 410);
      assert.equal((await Interview.findById(item.id))?.consumedAt, undefined);
      assert.equal((await request("join", other)).status, 201);
      assert.equal((await request("resolve", other)).status, 410);
      assert.equal((await request("resolve")).status, 410);
      assert.equal((await request("resolve", sign(owner))).status, 200);
      await Interview.updateOne({ _id: item.id }, { invitationExpiresAt: new Date(0) });
      assert.equal((await request("resolve", sign(owner))).status, 410);
      await cancel(item.id);
      assert.equal((await request("resolve")).status, 410);
    });

    const interview = await create();
    const interviewId = interview.id;
    const replies = await Promise.all(
      ["Alex", "Sam"].map((name) => join(interview.invitationLink, name)),
    );
    assert.deepEqual(replies.map((r) => r.status).sort(), [201, 410]);
    const result = await replies.find((r) => r.ok)!.json();
    assert.deepEqual(Object.keys(result.data).sort(), ["expiresAt", "guestToken", "interviewId"]);
    const guest = { interviewId, guestToken: result.data.guestToken };
    const host = { interviewId, accessToken: sign(owner) };
    const record = await Interview.findById(interviewId)
      .select("+guestHash +invitationTokenHash")
      .orFail();
    assert.equal(record.guestHash, hashToken(guest.guestToken));
    assert.ok(record.consumedAt);
    assert.equal((await join(interview.invitationLink)).status, 410);

    await t.test("refresh and reconnect preserve a single candidate identity", async () => {
      await connect(host);
      await connect(host);
      const first = await connect(guest);
      first.disconnect();
      const refreshed = await connect(guest);
      const closed = once(refreshed, "disconnect");
      refreshed.io.engine.close();
      await closed;
      await connect(guest);
      await connect(guest);
      assert.equal(
        (await Interview.findById(interviewId))?.consumedAt?.getTime(),
        record.consumedAt?.getTime(),
      );
      const members = await rooms.in(interviewId).fetchSockets();
      assert.equal(members.length, 4);
      assert.deepEqual(new Set(members.map((s) => s.data.role)), new Set(["candidate", "interviewer"]));
    });

    await t.test("rejects non-owner, third guest and cross-room credentials", async () => {
      await assert.rejects(
        connect({ interviewId, accessToken: sign(new Types.ObjectId().toString()) }),
        /denied/,
      );
      await assert.rejects(
        connect({ interviewId, guestToken: randomBytes(32).toString("base64url") }),
        /denied/,
      );
      await assert.rejects(connect({ ...guest, interviewId: (await create()).id }), /denied/);
    });

    await t.test("expired guest cannot reconnect or consume again", async () => {
      await Interview.updateOne({ _id: interviewId }, { guestExpiresAt: new Date(0) });
      await assert.rejects(connect(guest), /denied/);
      assert.equal((await join(interview.invitationLink)).status, 410);
    });

    await t.test("cancellation disconnects current sockets and blocks re-entry", async () => {
      const disconnected = once(sockets[0]!, "disconnect");
      assert.equal((await cancel(interviewId)).status, 200);
      await disconnected;
      await assert.rejects(connect(host), /denied/);
      await assert.rejects(connect(guest), /denied/);
      assert.equal((await rooms.in(interviewId).fetchSockets()).length, 0);
    });

    await t.test("expired and cancelled invitations cannot admit anyone", async () => {
      const expired = await create();
      await Interview.updateOne({ _id: expired.id }, { invitationExpiresAt: new Date(0) });
      assert.equal((await join(expired.invitationLink)).status, 410);
      const cancelled = await create();
      assert.equal((await cancel(cancelled.id)).status, 200);
      assert.equal((await join(cancelled.invitationLink)).status, 410);
    });
  },
);
