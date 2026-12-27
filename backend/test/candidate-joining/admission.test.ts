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
        problemStatement: "Implement a queue",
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
    const disconnectedFrom = (socket: Socket) =>
      new Promise<void>((resolve) => socket.once("disconnect", () => resolve()));
    function connect(auth: object, inspect?: (data: unknown) => void) {
      const socket = io(url, { auth, forceNew: true, reconnection: false, transports: ["websocket"] });
      sockets.push(socket);
      return new Promise<Socket>((resolve, reject) => {
        socket.once("connect_error", reject);
        socket.once("room:joined", (data) => {
          inspect?.(data);
          resolve(socket);
        });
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
        assert.deepEqual(second.data.counts, { all: 8, notStarted: 7, live: 0, ended: 0, cancelled: 1 });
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

    await t.test(
      "management endpoints enforce owner, lifecycle, pagination and one-time link visibility",
      async () => {
        const id = new Types.ObjectId().toString();
        const api = (path: string, method = "GET", body?: object, user = id) =>
          fetch(url + "/api/interviews" + path, {
            method,
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + sign(user) },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
        const input = { title: "First", durationMinutes: 30, problemStatement: "Sort values" };
        const first = await api("", "POST", input);
        assert.equal(first.status, 201);
        const a = (await first.json()).data;
        const b = (await (await api("", "POST", { ...input, title: "Second" })).json()).data;
        assert.equal(a.status, "NOT_STARTED");
        assert.equal(a.programmingLanguage, "JavaScript");
        assert.notEqual(a.invitationLink, b.invitationLink);
        assert.ok(new Date(a.invitationExpiresAt).getTime() > Date.now());
        const list = (await (await api("?page=1&limit=1&status=NOT_STARTED")).json()).data;
        assert.deepEqual(list.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 });
        assert.equal(list.items[0].id, b.id);
        assert.equal((await (await api("?page=2&limit=1")).json()).data.items[0].id, a.id);
        assert.equal((await api("?limit=51")).status, 400);
        assert.equal((await api("?limit=0")).status, 400);
        const path = "/" + a.id;
        const regen = path + "/regenerate-invitation";
        for (const [route, method] of [
          [path, "GET"],
          [path + "/cancel", "PATCH"],
          [regen, "POST"],
        ] as const) {
          assert.equal((await api(route, method, undefined, owner)).status, 404);
        }
        const detail = (await (await api(path)).json()).data;
        assert.equal(detail.problemStatement, input.problemStatement);
        for (const view of [detail, list.items[0], a]) {
          assert.ok(!("invitationTokenHash" in view || "guestHash" in view));
        }
        assert.ok(!detail.invitationLink && !list.items[0].invitationLink);
        await Interview.updateOne({ _id: a.id }, { invitationExpiresAt: new Date(0) });
        const renewed = await api(regen, "POST");
        assert.equal(renewed.status, 200);
        const fresh = (await renewed.json()).data;
        assert.ok(!("invitationTokenHash" in fresh));
        assert.equal((await join(a.invitationLink)).status, 410);
        assert.equal((await join(fresh.invitationLink)).status, 201);
        assert.equal((await api(regen, "POST")).status, 409);
        assert.equal((await api(path + "/cancel", "PATCH")).status, 200);
        assert.equal((await api(regen, "POST")).status, 409);
        for (const status of ["live", "ended"]) {
          await Interview.updateOne({ _id: b.id }, { status });
          const filtered = (await (await api("?status=" + status.toUpperCase())).json()).data;
          assert.equal(filtered.items[0].status, status.toUpperCase());
          assert.equal((await api("/" + b.id + "/cancel", "PATCH")).status, 409);
          assert.equal((await api("/" + b.id + "/regenerate-invitation", "POST")).status, 409);
        }
      },
    );

    await t.test(
      "replacement and admission cannot both succeed with the original invitation",
      async () => {
        const item = await create();
        const [rotation, admission] = await Promise.all([
          fetch(url + "/api/interviews/" + item.id + "/regenerate-invitation", {
            method: "POST",
            headers: { Authorization: "Bearer " + sign(owner) },
          }),
          join(item.invitationLink),
        ]);
        if (rotation.status === 200) {
          assert.equal(admission.status, 410);
          assert.equal((await join((await rotation.json()).data.invitationLink)).status, 201);
        } else {
          assert.equal(rotation.status, 409);
          assert.equal(admission.status, 201);
        }
        assert.equal((await join(item.invitationLink)).status, 410);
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

    const submit = (link: string, body: object, jwt?: string) =>
      fetch(url + "/api/invites/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
        },
        body: JSON.stringify({ token: link.split("/").pop(), ...body }),
      });
    const credential = () => randomBytes(32).toString("base64url");
    await t.test(
      "name validation, concurrent retries and read-only recovery preserve the winning session",
      async () => {
        const item = await create();
        const guestToken = credential();
        const recover = { guestToken, recover: true };
        const retry = (displayName: string) => submit(item.invitationLink, { guestToken, displayName });
        for (const name of ["  ", "x".repeat(81)]) assert.equal((await retry(name)).status, 400);
        assert.equal(
          (await submit(item.invitationLink, { guestToken: "bad", displayName: "Sam" })).status,
          400,
        );
        assert.equal((await submit(item.invitationLink, recover)).status, 410);
        const results = await Promise.all([retry(" Alex "), retry(" Alex ")]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
        const initial = (await results[0]!.json()).data;
        assert.deepEqual(Object.keys(initial).sort(), ["expiresAt", "interviewId"]);
        const read = () => Interview.findById(item.id).select("+guestHash").lean().orFail();
        const before = await read();
        assert.equal(before.candidateName, "Alex");
        assert.ok(before.guestHash === hashToken(guestToken));
        const responses = await Promise.all([
          retry("New name"),
          ...Array.from({ length: 6 }, () => submit(item.invitationLink, recover)),
        ]);
        for (const r of responses) {
          assert.equal(r.status, 200);
          assert.deepEqual((await r.json()).data, initial);
        }
        assert.deepEqual(await read(), before);
        assert.equal((await submit(item.invitationLink, recover, sign(owner))).status, 410);
        assert.equal(
          (await submit(item.invitationLink, { ...recover, guestToken: credential() })).status,
          410,
        );
        const other = await create();
        assert.equal(
          (await submit(other.invitationLink, { guestToken, displayName: "Other" })).status,
          410,
        );
        assert.equal((await join(other.invitationLink)).status, 201);
        assert.equal((await submit(other.invitationLink, recover)).status, 410);
        await cancel(item.id);
        assert.equal((await submit(item.invitationLink, recover)).status, 410);
      },
    );
    await t.test(
      "different credentials race for one slot and recovery respects both expiries and ended rooms",
      async () => {
        for (const change of [
          { guestExpiresAt: new Date(0) },
          { invitationExpiresAt: new Date(0) },
          { status: "ended" },
        ]) {
          const item = await create();
          const tokens = [credential(), credential()];
          const responses = await Promise.all(
            tokens.map((guestToken) => submit(item.invitationLink, { guestToken, displayName: "Sam" })),
          );
          assert.deepEqual(responses.map((r) => r.status).sort(), [201, 410]);
          const guestToken = tokens[responses.findIndex((r) => r.ok)];
          await Interview.updateOne({ _id: item.id }, change);
          assert.equal((await submit(item.invitationLink, { guestToken, recover: true })).status, 410);
        }
      },
    );

    await t.test(
      "waiting snapshots expose only public data and inform the owner of admission",
      async () => {
        const item = await create();
        const interviewId = item.id;
        let snapshot: unknown;
        const host = await connect({ interviewId, accessToken: sign(owner) }, (data) => {
          snapshot = data;
        });
        const details = {
          interviewId,
          title: "Pairing",
          durationMinutes: 45,
          status: "NOT_STARTED",
          connectionState: "connected",
        };
        assert.deepEqual(snapshot, { ...details, role: "interviewer", candidateName: null });
        const update = new Promise<unknown>((resolve) => host.once("room:admitted", resolve));
        const guestToken = credential();
        assert.equal(
          (await submit(item.invitationLink, { guestToken, displayName: " Sam " })).status,
          201,
        );
        assert.deepEqual(await update, { candidateName: "Sam" });
        const guest = await connect({ interviewId, guestToken }, (data) => {
          snapshot = data;
        });
        assert.deepEqual(snapshot, { ...details, role: "candidate", candidateName: "Sam" });
        guest.disconnect();
        host.disconnect();
      },
    );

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

    const ownerSocket = await connect(host);
    await t.test("refresh and reconnect preserve a single candidate identity", async () => {
      await connect(host);
      const first = await connect(guest);
      first.disconnect();
      const refreshed = await connect(guest);
      const closed = disconnectedFrom(refreshed);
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
      const disconnected = disconnectedFrom(ownerSocket);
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
