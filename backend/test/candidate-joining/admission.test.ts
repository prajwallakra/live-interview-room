import { interviewClock } from "../../src/modules/interview-timer/utils/deadline.js";
import {
  openDocument,
  setEnding,
  closeDocument,
} from "../../src/modules/live-collaboration/sockets/document.socket.js";
import { saveDocument } from "../../src/modules/live-collaboration/services/snapshots.js";
import * as Y from "yjs";
import { LiveDocument } from "../../src/modules/live-collaboration/services/document.js";
import { starterCode } from "../../src/modules/live-collaboration/utils/starter-code.js";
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
import { createInterview, transitionInterview } from "../../src/modules/interview-management/services/interview.service.js";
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

    const transition = (id: string, action: "start" | "end", bearer = sign(owner)) =>
      fetch(url + "/api/interviews/" + id + "/" + action, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
        },
        body: JSON.stringify({ role: "interviewer", interviewerId: owner }),
      });
    const replace = (id: string, bearer = sign(owner)) =>
      fetch(url + "/api/interviews/" + id + "/regenerate-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + bearer },
        body: JSON.stringify({ replaceAdmitted: true }),
      });

    await t.test("confirmed replacement revokes every waiting tab and only permits the new guest", async () => {
      const item = await create();
      const interviewId = item.id;
      const guestToken = credential();
      const auth = { interviewId, guestToken };
      const host = await connect({ interviewId, accessToken: sign(owner) });
      assert.equal((await submit(item.invitationLink, { guestToken, displayName: "First" })).status, 201);
      const tabs = await Promise.all([connect(auth), connect(auth)]);
      assert.equal((await replace(interviewId, sign(String(new Types.ObjectId())))).status, 404);
      assert.equal((await replace(interviewId, guestToken)).status, 401);
      const removed = Promise.all(tabs.map(disconnectedFrom));
      const response = await replace(interviewId);
      assert.equal(response.status, 200);
      const fresh = (await response.json()).data;
      await removed;
      assert.ok(host.connected);
      assert.equal(fresh.invitationStatus, "pending");
      assert.ok(fresh.invitationLink !== item.invitationLink);
      assert.ok(Date.parse(fresh.invitationExpiresAt) > Date.now());
      for (const key of ["guestHash", "revokedGuestHashes", "invitationTokenHash", "consumedAt",
        "guestExpiresAt", "candidateName", "revokedGuestHash"]) assert.ok(!(key in fresh));
      assert.equal(fresh.problemStatement, item.problemStatement);
      assert.equal(fresh.durationMinutes, item.durationMinutes);
      assert.equal(fresh.title, item.title);
      assert.equal(fresh.programmingLanguage, item.programmingLanguage);
      const row = await Interview.findById(interviewId).select("+guestHash +invitationTokenHash").orFail();
      assert.equal(row.guestHash, undefined);
      assert.ok(row.invitationTokenHash === hashToken(fresh.invitationLink.split("/").pop()));
      assert.equal((await transition(interviewId, "start")).status, 409);
      assert.equal((await join(item.invitationLink)).status, 410);
      assert.equal((await submit(item.invitationLink, { guestToken, recover: true })).status, 410);
      assert.equal((await submit(fresh.invitationLink, { guestToken, displayName: "Old" })).status, 410);
      await assert.rejects(connect(auth), /denied/);
      const next = credential();
      assert.equal((await submit(fresh.invitationLink, { guestToken: next, displayName: "New" })).status, 201);
      const candidate = await connect({ interviewId, guestToken: next });
      const started = once(candidate, "interview:started");
      assert.equal((await transition(interviewId, "start")).status, 200);
      assert.equal((await started)[0].candidateName, "New");
      assert.equal((await replace(interviewId)).status, 409);
      assert.ok(candidate.connected && host.connected);
      await assert.rejects(connect(auth), /denied/);
      assert.equal((await transition(interviewId, "end")).status, 200);
      assert.equal((await replace(interviewId)).status, 409);
    });

    await t.test("a handshake authorized before rotation cannot join the replacement's live room", async () => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "Waiting" });
      // Hold this socket between the real authorization middleware and socket.join.
      const paused = new Promise<() => void>((resolve) => {
        rooms.use((peer, next) => {
          if (peer.data.id === item.id && peer.data.guestHash === hashToken(guestToken))
            resolve(next);
          else next();
        });
      });
      const stale = io(url, {
        auth: { interviewId: item.id, guestToken }, forceNew: true,
        reconnection: false, transports: ["websocket"],
      });
      sockets.push(stale);
      const messages: string[] = [];
      stale.onAny((event) => messages.push(event));
      const removed = disconnectedFrom(stale);
      const resume = await paused;
      const response = await replace(item.id);
      assert.equal(response.status, 200);
      assert.equal((await join((await response.json()).data.invitationLink, "New")).status, 201);
      assert.equal((await transition(item.id, "start")).status, 200);
      resume();
      await removed;
      assert.deepEqual(messages, []);
      assert.equal((await transition(item.id, "end")).status, 200);
    });

    await t.test("start and confirmed replacement cannot both win", async () => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "First" });
      const guest = await connect({ interviewId: item.id, guestToken });
      const removed = disconnectedFrom(guest);
      const [start, rotation] = await Promise.all([transition(item.id, "start"), replace(item.id)]);
      assert.deepEqual([start.status, rotation.status].sort(), [200, 409]);
      if (start.ok) {
        assert.ok(guest.connected);
        assert.equal((await transition(item.id, "end")).status, 200);
      } else {
        await removed;
        assert.equal((await transition(item.id, "start")).status, 409);
      }
    });

    await t.test(
      "lifecycle requires owner and valid admission, rejects expired and cancelled starts",
      async () => {
        const item = await create();
        for (const action of ["start", "end"] as const) {
          assert.equal((await transition(item.id, action, "")).status, 401);
          assert.equal(
            (await transition(item.id, action, sign(String(new Types.ObjectId())))).status,
            404,
          );
          assert.equal((await transition(item.id, action)).status, 409);
          assert.equal((await transition("bad", action)).status, 404);
        }
        const guestToken = credential();
        await submit(item.invitationLink, { displayName: "Sam", guestToken });
        assert.equal((await transition(item.id, "start", guestToken)).status, 401);
        await Interview.updateOne({ _id: item.id }, { guestExpiresAt: new Date(0) });
        assert.equal((await transition(item.id, "start")).status, 409);
        assert.equal((await Interview.findById(item.id))?.startedAt, undefined);
        await cancel(item.id);
        assert.equal((await transition(item.id, "start")).status, 409);
      },
    );
    await t.test(
      "atomic lifecycle, live-only problem, reconnect, immutable recovery and final revocation",
      async () => {
        const item = await create();
        const interviewId = item.id;
        const guestToken = credential();
        const guest = { interviewId, guestToken };
        const host = { interviewId, accessToken: sign(owner) };
        await submit(item.invitationLink, { guestToken, displayName: "Robin" });
        const read = () => Interview.findById(interviewId).select("+guestHash").lean().orFail();
        const before = await read();
        let snapshot: unknown;
        const candidate = await connect(guest, (data) => {
          snapshot = data;
        });
        const interviewer = await connect(host);
        assert.ok(!JSON.stringify(snapshot).includes("problemStatement"));
        const startEvent = new Promise<unknown>((resolve) =>
          candidate.once("interview:started", resolve),
        );
        const race = async (action: "start" | "end") => {
          const replies = await Promise.all([
            transition(interviewId, action),
            transition(interviewId, action),
          ]);
          assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
          const { data } = await replies.find((r) => r.ok)!.json();
          assert.ok(!("guestHash" in data || "invitationTokenHash" in data));
          return data;
        };
        const started = await race("start");
        assert.equal(started.status, "LIVE");
        assert.ok(started.startedAt);
        const live = {
          interviewId,
          role: "candidate",
          status: "LIVE",
          connectionState: "connected",
          title: item.title,
          candidateName: "Robin",
          durationMinutes: 45,
          programmingLanguage: "JavaScript",
          startedAt: started.startedAt,
          problemStatement: "Implement a queue",
        };
        assert.deepEqual(await startEvent, live);
        assert.equal((await cancel(interviewId)).status, 409);
        assert.equal((await join(item.invitationLink)).status, 410);
        await assert.rejects(connect({ interviewId, guestToken: credential() }), /denied/);
        await assert.rejects(
          connect({ interviewId, accessToken: sign(String(new Types.ObjectId())) }),
          /denied/,
        );
        const second = await connect(guest, (data) => {
          snapshot = data;
        });
        assert.deepEqual(snapshot, live);
        const otherHost = await connect(host, (data) => {
          snapshot = data;
        });
        assert.deepEqual(snapshot, { ...live, role: "interviewer" });
        const recover = (key = guestToken) =>
          submit(item.invitationLink, { recover: true, guestToken: key });
        assert.equal((await recover(credential())).status, 410);
        const beforeRecovery = await read();
        const results = await Promise.all([
          recover(),
          recover(),
          submit(item.invitationLink, { guestToken, displayName: "Changed" }),
        ]);
        for (const r of results) {
          assert.equal(r.status, 200);
          assert.deepEqual((await r.json()).data, {
            interviewId,
            expiresAt: before.guestExpiresAt?.toISOString(),
          });
        }
        assert.deepEqual(await read(), beforeRecovery);
        assert.ok(before.guestHash === beforeRecovery.guestHash);
        assert.deepEqual(before.guestExpiresAt, beforeRecovery.guestExpiresAt);
        const endedEvent = new Promise<unknown>((resolve) => candidate.once("interview:ended", resolve));
        const closed = Promise.all([candidate, interviewer, second, otherHost].map(disconnectedFrom));
        const ended = await race("end");
        assert.equal(ended.status, "ENDED");
        assert.ok(ended.endedAt);
        assert.equal(ended.startedAt, started.startedAt);
        assert.deepEqual(await endedEvent, { interviewId, status: "ENDED", endedAt: ended.endedAt });
        await closed;
        assert.equal((await read()).guestHash, undefined);
        assert.equal((await recover()).status, 410);
        assert.equal((await transition(interviewId, "start")).status, 409);
        await assert.rejects(connect(guest), /denied/);
        await assert.rejects(connect(host), /denied/);
      },
    );

    await t.test(
      "only live owners set language and presence counts verified roles across tabs",
      async () => {
        const item = await create();
        const guestToken = credential();
        const hostAuth = { interviewId: item.id, accessToken: sign(owner) };
        const guestAuth = { interviewId: item.id, guestToken };
        const host = await connect(hostAuth);
        const change = (client: Socket, payload: object) =>
          client.timeout(2000).emitWithAck("workspace:language", payload);
        const next = (client: Socket) =>
          new Promise<unknown>((resolve) => client.once("workspace:state", resolve));
        const both = { interviewer: true, candidate: true, language: "JavaScript" };
        assert.equal((await change(host, { language: "Go" })).error, "forbidden");
        assert.equal(
          (await submit(item.invitationLink, { guestToken, displayName: "Alex" })).status,
          201,
        );
        const guest = await connect(guestAuth);
        const started = next(host);
        await transition(item.id, "start");
        assert.deepEqual(await started, both);
        assert.equal((await change(guest, { language: "Python" })).error, "forbidden");
        for (const payload of [
          { language: "invalid" },
          { language: "Go", role: "interviewer" },
          { language: "Go", interviewId: item.id },
          { language: 1 },
        ])
          assert.equal((await change(host, payload)).error, "invalid_language");
        const changed = next(guest);
        assert.equal((await change(host, { language: "Python" })).ok, true);
        const python = { ...both, language: "Python" };
        assert.deepEqual(await changed, python);
        const joined = next(host);
        let snapshot: unknown;
        const tab = await connect(guestAuth, (data) => {
          snapshot = data;
        });
        assert.equal((snapshot as { programmingLanguage: string }).programmingLanguage, "Python");
        assert.deepEqual(await joined, python);
        const stillHere = next(host);
        guest.disconnect();
        assert.deepEqual(await stillHere, python);
        const offline = next(host);
        tab.disconnect();
        assert.deepEqual(await offline, { ...python, candidate: false });
        const back = next(host);
        const reconnected = await connect(guestAuth);
        assert.deepEqual(await back, python);
        const gone = next(reconnected);
        host.disconnect();
        assert.deepEqual(await gone, { ...python, interviewer: false });
        await transition(item.id, "end");
        await assert.rejects(connect(hostAuth), /denied/);
      },
    );

    await t.test(
      "live documents isolate rooms, validate writes and resync without reseeding",
      async (t) => {
        const destroy = t.mock.method(LiveDocument.prototype, "destroy");
        const item = await create();
        const guestToken = credential();
        const hostAuth = { interviewId: item.id, accessToken: sign(owner) };
        const guestAuth = { interviewId: item.id, guestToken };
        const host = await connect(hostAuth);
        const ask = (client: Socket, event: string, payload: object) =>
          client.timeout(3000).emitWithAck(event, payload);
        const sync = async (client: Socket, doc: Y.Doc) => {
          const reply = await ask(client, "doc:sync", { stateVector: Y.encodeStateVector(doc) });
          assert.equal(reply.ok, true);
          Y.applyUpdate(doc, reply.update);
          return doc.getText("code");
        };
        const send = (client: Socket, update: Uint8Array) => ask(client, "doc:update", { update });
        const empty = { stateVector: new Uint8Array([0]) };
        assert.equal((await ask(host, "doc:sync", empty)).error, "forbidden");
        assert.equal(
          (await submit(item.invitationLink, { guestToken, displayName: "Lee" })).status,
          201,
        );
        assert.equal((await transition(item.id, "start")).status, 200);
        await assert.rejects(connect({ ...guestAuth, guestToken: credential() }), /denied/);
        await assert.rejects(
          connect({ ...hostAuth, accessToken: sign(String(new Types.ObjectId())) }),
          /denied/,
        );
        const guest = await connect(guestAuth);
        assert.equal((await send(guest, new Uint8Array([0, 0]))).error, "forbidden");
        const a = new Y.Doc(),
          b = new Y.Doc();
        const left = await sync(host, a);
        const right = await sync(guest, b);
        const initial = starterCode("JavaScript");
        assert.equal(left.toString(), initial);
        assert.equal(right.toString(), initial);
        const other = await create();
        await submit(other.invitationLink, { guestToken: credential(), displayName: "Sam" });
        await transition(other.id, "start");
        const outsider = await connect({ ...hostAuth, interviewId: other.id });
        const isolated = new Y.Doc();
        await sync(outsider, isolated);
        let leaked = false;
        outsider.on("doc:update", () => {
          leaked = true;
        });
        assert.equal(
          (await ask(guest, "doc:sync", { ...empty, interviewId: other.id })).error,
          "invalid_payload",
        );
        assert.equal((await ask(guest, "doc:sync", { stateVector: new Uint8Array([255]) })).ok, false);
        assert.equal((await send(guest, new Uint8Array(65537))).error, "too_large");
        const foreign = new Y.Doc();
        foreign.getText("notes").insert(0, "unrelated");
        for (const update of [new Uint8Array([1, 2]), Y.encodeStateAsUpdate(foreign)])
          assert.equal((await send(guest, update)).ok, false);
        const vector = Y.encodeStateVector(a);
        left.insert(0, "A");
        right.insert(0, "B");
        const fromA = Y.encodeStateAsUpdate(a, vector);
        const fromB = Y.encodeStateAsUpdate(b, vector);
        const nextUpdate = (client: Socket) =>
          new Promise<{ update: Uint8Array }>((resolve) => client.once("doc:update", resolve));
        const seenByHost = nextUpdate(host);
        const seenByGuest = nextUpdate(guest);
        let received = 0;
        guest.on("doc:update", () => received++);
        const replies = await Promise.all([send(host, fromA), send(guest, fromB)]);
        assert.ok(replies.every((r) => r.ok));
        Y.applyUpdate(a, (await seenByHost).update);
        Y.applyUpdate(b, (await seenByGuest).update);
        assert.equal(left.toString(), right.toString());
        assert.match(left.toString(), /^(AB|BA)function/);
        assert.equal((await send(host, fromA)).ok, true);
        await sync(guest, b);
        assert.equal(received, 1);
        assert.equal((await sync(outsider, isolated)).toString(), initial);
        assert.equal(leaked, false);
        guest.disconnect();
        const before = Y.encodeStateVector(a);
        left.delete(0, left.length);
        assert.equal((await send(host, Y.encodeStateAsUpdate(a, before))).ok, true);
        host.disconnect();
        const again = await connect(guestAuth);
        const ownerAgain = await connect(hostAuth);
        assert.equal((await sync(again, b)).length, 0);
        const fresh = new Y.Doc();
        assert.equal((await sync(ownerAgain, fresh)).length, 0);
        const burst = await Promise.all(Array.from({ length: 18 }, () => ask(again, "doc:sync", empty)));
        assert.ok(burst.some((r) => r.error === "rate_limited"));
        const ended = [again, ownerAgain].map(
          (client) =>
            new Promise<{ interviewId: string }>((resolve) => client.once("interview:ended", resolve)),
        );
        assert.equal((await transition(item.id, "end")).status, 200);
        for (const event of await Promise.all(ended)) assert.equal(event.interviewId, item.id);
        await assert.rejects(connect(guestAuth), /denied/);
        assert.equal(destroy.mock.callCount(), 1);
        await transition(other.id, "end");
        assert.equal(destroy.mock.callCount(), 2);
        for (const doc of [a, b, fresh, foreign, isolated]) doc.destroy();
      },
    );
    await t.test(
      "fresh registry restores binary code and language once, including intentional emptiness",
      async () => {
        const item = await create();
        const guestToken = credential();
        const auth = { interviewId: item.id, accessToken: sign(owner) };
        await submit(item.invitationLink, { guestToken, displayName: "Alex" });
        await transition(item.id, "start");
        const host = await connect(auth);
        const sync = async (socket: Socket) => {
          const doc = new Y.Doc();
          const { update } = await socket
            .timeout(2000)
            .emitWithAck("doc:sync", { stateVector: Y.encodeStateVector(doc) });
          Y.applyUpdate(doc, update);
          return doc;
        };
        const change = async (socket: Socket, doc: Y.Doc, code: string) => {
          const vector = Y.encodeStateVector(doc);
          const text = doc.getText("code");
          text.delete(0, text.length);
          if (code) text.insert(0, code);
          const result = await socket
            .timeout(2000)
            .emitWithAck("doc:update", { update: Y.encodeStateAsUpdate(doc, vector) });
          assert.equal(result.ok, true);
        };
        const client = await sync(host);
        await change(host, client, "print(42)");
        assert.ok(
          (await host.timeout(2000).emitWithAck("workspace:language", { language: "Python" })).ok,
        );
        const current = await openDocument(rooms, item.id);
        const revision = await current.writer.flush();
        const stale = {
          snapshotRevision: revision,
          codeSnapshot: current.document.snapshot(),
          programmingLanguage: "Python",
        };
        await saveDocument(item.id, stale); // lost acknowledgement, same bytes and revision
        host.disconnect();
        closeDocument(rooms, item.id);
        const loaded = await Promise.all(Array.from({ length: 8 }, () => openDocument(rooms, item.id)));
        assert.equal(new Set(loaded).size, 1);
        assert.notEqual(loaded[0], current);
        assert.equal(loaded[0]?.language, "Python");
        assert.equal(loaded[0]?.writer.state, "saved");
        const guest = await connect({ interviewId: item.id, guestToken });
        const recovered = await sync(guest);
        assert.equal(recovered.getText("code").toString(), "print(42)");
        assert.deepEqual(Y.encodeStateVector(recovered), Y.encodeStateVector(client));
        await change(guest, recovered, "");
        guest.disconnect();
        const next = await loaded[0]!.writer.flush();
        assert.ok(next > revision);
        await assert.rejects(saveDocument(item.id, stale), /conflict/);
        closeDocument(rooms, item.id);
        const freshHost = await connect(auth);
        const empty = await sync(freshHost);
        assert.equal(empty.getText("code").length, 0);
        const normal = await Interview.findById(item.id).lean().orFail();
        const ended = await (await transition(item.id, "end")).json();
        for (const record of [normal, ended.data]) {
          for (const key of ["codeSnapshot", "snapshotRevision", "snapshotSavedAt"])
            assert.ok(!(key in record));
          assert.equal(record.programmingLanguage, "Python");
        }
        const stored = await Interview.findById(item.id)
          .select("+codeSnapshot +snapshotRevision +snapshotSavedAt")
          .orFail();
        assert.ok(Buffer.isBuffer(stored.codeSnapshot));
        assert.equal(stored.snapshotRevision, next);
        assert.ok(stored.snapshotSavedAt instanceof Date);
        for (const doc of [client, recovered, empty]) doc.destroy();
      },
    );

    await t.test(
      "end freezes edits, retains a failed final save and destroys only after successful retry",
      async (t) => {
        const item = await create();
        await submit(item.invitationLink, { guestToken: credential(), displayName: "Sam" });
        await transition(item.id, "start");
        const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
        const session = await openDocument(rooms, item.id);
        await session.writer.flush();
        const language = (language: string) =>
          host.timeout(2000).emitWithAck("workspace:language", { language });
        assert.ok((await language("Rust")).ok);
        const destroyed = t.mock.method(session.document, "destroy");
        let signal!: () => void, resume!: () => void;
        const saving = new Promise<void>((resolve) => {
          signal = resolve;
        });
        const paused = new Promise<void>((resolve) => {
          resume = resolve;
        });
        const failing = t.mock.method(Interview, "updateOne", async () => {
          signal();
          await paused;
          throw new Error("Temporary database failure");
        });
        const request = transition(item.id, "end");
        await saving;
        assert.equal((await language("Go")).ok, false);
        assert.equal(destroyed.mock.callCount(), 0);
        resume();
        assert.equal((await request).status, 503);
        failing.mock.restore();
        assert.equal(destroyed.mock.callCount(), 0);
        assert.equal(session.writer.state, "retrying");
        assert.equal((await Interview.findById(item.id).orFail()).status, "live");
        assert.ok((await language("Swift")).ok);
        const ended = await transition(item.id.toUpperCase(), "end");
        assert.equal(ended.status, 200);
        assert.equal(destroyed.mock.callCount(), 1);
        assert.equal((await Interview.findById(item.id).orFail()).programmingLanguage, "Swift");
      },
    );

    for (const lateCommit of [false, true]) {
      await t.test("ambiguous end stays frozen until " + (lateCommit ? "late commit reconciliation" : "guarded retry"), async (t) => {
        const item = await create();
        await submit(item.invitationLink, { guestToken: credential(), displayName: "Sam" });
        await transition(item.id, "start");
        const auth = { interviewId: item.id, accessToken: sign(owner) };
        const host = await connect(auth);
        const session = await openDocument(rooms, item.id);
        const revision = await session.writer.flush();
        const destroyed = t.mock.method(session.document, "destroy");
        const failure = t.mock.method(Interview, "findOneAndUpdate", async () => {
          throw new mongoose.mongo.MongoNetworkError("Lost response");
        });
        const response = await transition(item.id, "end");
        failure.mock.restore();
        assert.equal(response.status, 503);
        assert.match((await response.json()).message, /read-only/);
        assert.equal((await Interview.findById(item.id).orFail()).status, "live");
        assert.equal(destroyed.mock.callCount(), 0);
        const other = await connect(auth);
        const sync = await other.timeout(2000).emitWithAck("doc:sync", { stateVector: new Uint8Array([0]) });
        assert.ok(sync.readOnly);
        const doc = new Y.Doc();
        Y.applyUpdate(doc, sync.update);
        doc.getText("code").insert(0, "late");
        const write = await other.timeout(2000).emitWithAck("doc:update", { update: Y.encodeStateAsUpdate(doc) });
        assert.equal(write.error, "forbidden");
        doc.destroy();
        const change = await host.timeout(2000).emitWithAck("workspace:language", { language: "Go" });
        assert.equal(change.error, "forbidden");
        assert.equal(await session.writer.flush(), revision);
        if (lateCommit) {
          // Simulate the original guarded operation committing after the provisional read.
          await transitionInterview(owner, item.id, "end", revision);
        }
        assert.equal((await transition(item.id, "end", sign(String(new Types.ObjectId())))).status, 404);
        const closed = Promise.all([host, other].map(disconnectedFrom));
        assert.equal((await transition(item.id, "end")).status, 200);
        await closed;
        assert.equal(destroyed.mock.callCount(), 1);
        const row = await Interview.findById(item.id).select("+snapshotRevision").orFail();
        assert.equal(row.status, "ended");
        assert.equal(row.snapshotRevision, revision);
      });
    }

    await t.test("a definite conditional miss allows another edit before the deadline", async (t) => {
      const item = await create();
      await submit(item.invitationLink, { guestToken: credential(), displayName: "Sam" });
      await transition(item.id, "start");
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const miss = t.mock.method(Interview, "findOneAndUpdate", async () => null);
      assert.equal((await transition(item.id, "end")).status, 409);
      miss.mock.restore();
      const rejected = new mongoose.mongo.MongoServerError({ message: "Rejected write" });
      rejected.addErrorLabel("NoWritesPerformed");
      const noWrite = t.mock.method(Interview, "findOneAndUpdate", async () => { throw rejected; });
      assert.equal((await transition(item.id, "end")).status, 500);
      noWrite.mock.restore();
      assert.ok((await host.timeout(2000).emitWithAck("workspace:language", { language: "Go" })).ok);
      assert.equal((await transition(item.id, "end")).status, 200);
    });

    await t.test("a failed end notification still releases the saved session and disconnects both roles", async (t) => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "Sam" });
      await transition(item.id, "start");
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const guest = await connect({ interviewId: item.id, guestToken });
      const session = await openDocument(rooms, item.id);
      const destroyed = t.mock.method(session.document, "destroy");
      const closed = Promise.all([host, guest].map(disconnectedFrom));
      const notification = t.mock.method(rooms, "to", () => {
        throw new Error("Injected room notification failure");
      });
      assert.equal((await transition(item.id, "end")).status, 200);
      await closed;
      assert.equal(notification.mock.callCount(), 1);
      assert.equal(session.writer.state, "saved");
      assert.equal(destroyed.mock.callCount(), 1);
      assert.equal((await Interview.findById(item.id).orFail()).status, "ended");
    });

    await t.test("deadline crossing during Yjs and language validation prevents either commit", async (t) => {
      const item = await create();
      await submit(item.invitationLink, { guestToken: credential(), displayName: "Sam" });
      await transition(item.id, "start");
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const session = await openDocument(rooms, item.id);
      const revision = await session.writer.flush();
      const sync = await host.timeout(2000).emitWithAck("doc:sync", { stateVector: new Uint8Array([0]) });
      const doc = new Y.Doc();
      Y.applyUpdate(doc, sync.update);
      doc.getText("code").insert(0, "too late");
      const before = session.document.snapshot();
      let checks = 0;
      t.mock.method(interviewClock, "check", () => ({
        state: ++checks === 1 ? "running" : "expired",
      }));
      const reply = await host.timeout(2000).emitWithAck("doc:update", { update: Y.encodeStateAsUpdate(doc) });
      assert.equal(reply.error, "forbidden");
      assert.equal(checks, 2);
      assert.deepEqual(session.document.snapshot(), before);
      checks = 0;
      const language = await host.timeout(2000).emitWithAck("workspace:language", { language: "Go" });
      assert.equal(language.error, "forbidden");
      assert.equal(checks, 2);
      assert.equal(session.language, "JavaScript");
      assert.equal(await session.writer.flush(), revision);
      assert.equal((await transition(item.id, "end")).status, 200);
      doc.destroy();
    });

    await t.test("timer sync is live-only, server-owned and restored on reconnect", async (t) => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "Sam" });
      const auth = { interviewId: item.id, guestToken };
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const guest = await connect(auth);
      const nextTimer = (socket: Socket) =>
        new Promise<{ deadline: number; serverNow: number | null; phase: string; readOnly: boolean }>(
          (resolve) => socket.once("timer:sync", resolve),
        );
      const first = Promise.all([nextTimer(host), nextTimer(guest)]);
      guest.emit("timer:sync", { deadline: 1, role: "interviewer", interviewId: owner });
      const { data } = await (await transition(item.id, "start")).json();
      const deadline = Date.parse(data.startedAt) + data.durationMinutes * 60_000;
      const [a, b] = await first;
      assert.deepEqual(a, b);
      assert.equal(a.deadline, deadline);
      assert.equal(a.phase, "running");
      assert.equal(a.readOnly, false);
      assert.ok(a.serverNow && a.serverNow < deadline);
      assert.deepEqual(Object.keys(a).sort(), ["deadline", "phase", "readOnly", "serverNow"]);
      await assert.rejects(connect({ interviewId: item.id, accessToken: sign(new Types.ObjectId().toString()) }));
      const departed = nextTimer(host);
      guest.disconnect();
      await departed;
      const socket = io(url, { auth, transports: ["websocket"], reconnection: false });
      sockets.push(socket);
      assert.equal((await nextTimer(socket)).deadline, deadline);
      const peer = rooms.sockets.sockets.get(socket.id!)!;
      let phase = "running";
      let now = deadline - 5000;
      t.mock.method(interviewClock, "check", () =>
        phase === "unavailable" ? { state: phase } : { state: phase, serverNow: now },
      );
      for (phase of ["unavailable", "uncertain", "running", "expired"]) {
        now += 100;
        const tick = nextTimer(socket);
        peer.conn.emit("heartbeat");
        assert.deepEqual(await tick, {
          deadline, phase, serverNow: phase === "unavailable" ? null : now, readOnly: phase !== "running",
        });
      }
      phase = "running";
      const frozen = nextTimer(socket);
      setEnding(rooms, item.id, "saving");
      assert.equal((await frozen).phase, "finalizing");
      const during = nextTimer(socket);
      peer.conn.emit("heartbeat");
      assert.equal((await during).readOnly, true);
      setEnding(rooms, item.id, false);
      assert.equal((await transition(item.id, "end")).status, 200);
    });

    await t.test("only running clocks permit writes, while authorized peers can still sync", async (t) => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "Sam" });
      const { data } = await (await transition(item.id, "start")).json();
      const deadline = Date.parse(data.startedAt) + data.durationMinutes * 60_000;
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const guest = await connect({ interviewId: item.id, guestToken });
      const session = await openDocument(rooms, item.id);
      assert.equal(session.deadline, deadline);
      const sync = (socket: Socket) =>
        socket.timeout(2000).emitWithAck("doc:sync", { stateVector: new Uint8Array([0]) });
      const change = (socket: Socket, language: string) =>
        socket.timeout(2000).emitWithAck("workspace:language", { language });
      const write = (update: Uint8Array) => guest.timeout(2000).emitWithAck("doc:update", { update });
      let now = deadline - 1;
      let status = "running";
      t.mock.method(interviewClock, "check", (value: number) => {
        assert.equal(value, deadline);
        return { state: status, serverNow: now, remainingMs: Math.max(0, deadline - now) };
      });
      const refresh = t.mock.method(interviewClock, "refreshIfNeeded");
      const peer = rooms.sockets.sockets.get(guest.id!)!;
      peer.conn.emit("heartbeat");
      assert.equal(refresh.mock.callCount(), 1);
      const doc = new Y.Doc();
      const initial = await sync(guest);
      assert.equal(initial.readOnly, false);
      Y.applyUpdate(doc, initial.update);
      doc.getText("code").insert(0, "accepted");
      assert.ok((await write(Y.encodeStateAsUpdate(doc))).ok);
      assert.equal((await change(guest, "Go")).error, "forbidden");
      assert.ok((await change(host, "Go")).ok);
      const revision = await session.writer.flush();
      doc.getText("code").insert(0, "late");
      const late = Y.encodeStateAsUpdate(doc);
      for (status of ["unavailable", "uncertain", "expired", "expired"]) {
        now = status === "expired" ? now + 1 : deadline - 1;
        assert.equal((await write(late)).error, "forbidden");
        assert.equal((await change(host, "Rust")).error, "forbidden");
        const result = await sync(guest);
        assert.equal(result.readOnly, true);
        const view = new Y.Doc();
        Y.applyUpdate(view, result.update);
        assert.equal(view.getText("code").toString(), "accepted" + starterCode("JavaScript"));
        view.destroy();
      }
      assert.equal(await session.writer.flush(), revision);
      assert.equal(session.language, "Go");
      assert.equal(refresh.mock.callCount(), 1);
      assert.equal((await transition(item.id, "end")).status, 200);
      const row = await Interview.findById(item.id).select("+snapshotRevision").orFail();
      assert.equal(row.snapshotRevision, revision);
      doc.destroy();
    });

    await t.test("an overdue persisted live room reopens read-only without timer registration", async () => {
      const item = await create();
      await submit(item.invitationLink, { guestToken: credential(), displayName: "Sam" });
      await transition(item.id, "start");
      const session = await openDocument(rooms, item.id);
      const revision = await session.writer.flush();
      closeDocument(rooms, item.id);
      await Interview.updateOne({ _id: item.id }, { $set: { startedAt: new Date(0) } });
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const sync = await host.timeout(2000).emitWithAck("doc:sync", {
        stateVector: new Uint8Array([0]),
      });
      assert.ok(sync.ok && sync.readOnly);
      const doc = new Y.Doc();
      Y.applyUpdate(doc, sync.update);
      doc.getText("code").insert(0, "late");
      const reply = await host.timeout(2000).emitWithAck("doc:update", {
        update: Y.encodeStateAsUpdate(doc),
      });
      assert.equal(reply.error, "forbidden");
      const language = await host.timeout(2000).emitWithAck("workspace:language", { language: "Go" });
      assert.equal(language.error, "forbidden");
      assert.equal((await transition(item.id, "end")).status, 200);
      const row = await Interview.findById(item.id).select("+snapshotRevision").orFail();
      assert.equal(row.snapshotRevision, revision);
      doc.destroy();
    });

    await t.test("expiry during a failed manual save freezes edits but allows reads and retry", async (t) => {
      const item = await create();
      const guestToken = credential();
      await submit(item.invitationLink, { guestToken, displayName: "Sam" });
      await transition(item.id, "start");
      const host = await connect({ interviewId: item.id, accessToken: sign(owner) });
      const session = await openDocument(rooms, item.id);
      const revision = await session.writer.flush();
      const change = (language: string) =>
        host.timeout(2000).emitWithAck("workspace:language", { language });
      assert.ok((await change("Go")).ok);
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => { release = resolve; });
      const failed = t.mock.method(Interview, "updateOne", async () => {
        await blocked;
        throw new Error("Temporary outage");
      });
      const frozen = new Promise<boolean>((resolve) => host.once("doc:ending", resolve));
      const ending = transition(item.id, "end");
      try {
        assert.equal(await frozen, true);
        assert.equal((await transition(item.id, "end")).status, 409);
        assert.equal((await transition(item.id, "end", sign(String(new Types.ObjectId())))).status, 404);
        const guest = await connect({ interviewId: item.id, guestToken });
        const sync = await guest.timeout(2000).emitWithAck("doc:sync", {
          stateVector: new Uint8Array([0]),
        });
        assert.ok(sync.ok && sync.readOnly && sync.update.length);
        t.mock.method(interviewClock, "check", () => ({
          state: "expired", remainingMs: 0, serverNow: session.deadline,
        }));
      } finally {
        release();
      }
      assert.equal((await ending).status, 503);
      failed.mock.restore();
      assert.equal(session.writer.state, "retrying");
      assert.equal((await change("Rust")).error, "forbidden");
      const destroyed = t.mock.method(session.document, "destroy");
      assert.equal((await transition(item.id, "end")).status, 200);
      assert.equal(destroyed.mock.callCount(), 1);
      const row = await Interview.findById(item.id).select("+snapshotRevision").orFail();
      assert.equal(row.snapshotRevision, revision + 1);
      assert.equal(row.programmingLanguage, "Go");
    });

    await t.test("corrupt or oversized BSON never falls back to starter code", async () => {
      const item = await create();
      await Interview.updateOne(
        { _id: item.id },
        { $set: { status: "live", snapshotRevision: 9, snapshotSavedAt: new Date() } },
      );
      for (const codeSnapshot of [Buffer.from([1, 2, 3]), Buffer.alloc(512 * 1024 + 1)]) {
        await Interview.updateOne({ _id: item.id }, { $set: { codeSnapshot } });
        await assert.rejects(openDocument(rooms, item.id));
        assert.equal((await transition(item.id, "end")).status, 503);
        const row = await Interview.findById(item.id).select("+snapshotRevision").orFail();
        assert.equal(row.snapshotRevision, 9);
        assert.equal(row.status, "live");
      }
    });

    await t.test("owner date ranges, pagination, deletion and revocation", async () => {
      const item = await createInterview(owner, {
        title: "Date range",
        durationMinutes: 30,
        programmingLanguage: "Go",
        problemStatement: "Queue",
        scheduledAt: "2040-03-10T23:59:59Z",
      });
      const api = (path: string, method = "GET", user = owner) =>
        fetch(url + "/api/interviews" + path, {
          method,
          headers: user ? { Authorization: "Bearer " + sign(user) } : {},
        });
      const range = "?dateField=scheduledAt&from=2040-03-10T00:00:00Z&until=2040-03-11T00:00:00Z";
      const result = (await (await api(range + "&page=5&limit=1&status=NOT_STARTED")).json()).data;
      assert.equal(result.items[0].id, item.id);
      assert.equal(result.counts.all, 1);
      assert.equal(result.pagination.page, 1);
      assert.equal(
        (await (await api(range.replace("scheduledAt", "createdAt"))).json()).data.counts.all,
        0,
      );
      assert.equal(
        (await (await api("?dateField=scheduledAt&until=2040-03-10T23:59:59Z")).json()).data.items.some(
          (row: { id: string }) => row.id === item.id,
        ),
        false,
      );
      assert.equal((await api("?from=no")).status, 400);
      assert.equal((await api("?dateField=invalid")).status, 400);
      assert.equal((await api("?from=2025-02-01T00:00:00Z&until=2025-01-01T00:00:00Z")).status, 400);
      const path = "/" + item.id;
      assert.equal((await api(path, "DELETE", "")).status, 401);
      assert.equal((await api(path, "DELETE", String(new Types.ObjectId()))).status, 404);
      assert.equal((await api(path, "DELETE")).status, 200);
      assert.equal((await api(path)).status, 404);
      assert.equal((await api(path, "DELETE")).status, 404);
      assert.equal((await (await api(range)).json()).data.counts.all, 0);
      assert.equal((await join(item.invitationLink)).status, 410);
      const live = await create();
      await submit(live.invitationLink, { guestToken: credential(), displayName: "Alex" });
      await transition(live.id, "start");
      assert.equal((await api("/" + live.id, "DELETE")).status, 409);
      await transition(live.id, "end");
      assert.equal((await api("/" + live.id, "DELETE")).status, 200);
      const stored = await Interview.findById(live.id).select("+codeSnapshot +deletedAt").orFail();
      assert.equal(stored.status, "ended");
      assert.ok(stored.deletedAt && stored.codeSnapshot);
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
