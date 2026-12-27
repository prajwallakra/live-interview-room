import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import test from "node:test";
import mongoose, { Types } from "mongoose";
import { attachRooms } from "../../src/modules/candidate-joining/sockets/room.socket.js";
import Interview from "../../src/modules/interview-management/models/interview.model.js";
import {
  openDocument,
  closeDocument,
} from "../../src/modules/live-collaboration/sockets/document.socket.js";

const port = process.env.TEST_MONGO_PORT;
test(
  "pending work survives a disconnected database and saved idle sessions release memory",
  { skip: !port && "Set TEST_MONGO_PORT to a local MongoDB port", timeout: 20000 },
  async (t) => {
    assert.match(port!, /^[0-9]{1,5}$/);
    const uri = "mongodb://127.0.0.1:" + port + "/recovery_test_" + new Types.ObjectId();
    const connect = () => mongoose.connect(uri, { bufferCommands: false });
    await connect();
    const rooms = attachRooms(createServer());
    t.after(async () => {
      t.mock.timers.reset();
      await rooms.close();
      if (!mongoose.connection.readyState) await connect();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    const item = await Interview.create({
      interviewerId: new Types.ObjectId(),
      title: "Recovery",
      problemStatement: "Queue",
      durationMinutes: 30,
      programmingLanguage: "Go",
      status: "live",
      invitationTokenHash: randomBytes(32).toString("hex"),
      invitationExpiresAt: new Date(),
    });
    const session = await openDocument(rooms, item.id);
    await session.writer.flush();
    await mongoose.disconnect();
    session.language = "Rust";
    session.writer.changed();
    await assert.rejects(session.writer.flush());
    assert.equal(session.writer.state, "retrying");
    assert.throws(() => closeDocument(rooms, item.id), /pending/);
    assert.equal(await openDocument(rooms, item.id), session);
    await connect();
    await session.writer.flush();
    assert.equal(session.writer.state, "saved");
    closeDocument(rooms, item.id);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const fresh = await openDocument(rooms, item.id);
    assert.equal(fresh.language, "Rust");
    const destroy = t.mock.method(fresh.document, "destroy");
    t.mock.timers.tick(300000);
    assert.equal(destroy.mock.callCount(), 1);
    t.mock.timers.reset();
    const reloaded = await openDocument(rooms, item.id);
    assert.notEqual(reloaded, fresh);
    assert.equal(reloaded.language, "Rust");
    closeDocument(rooms, item.id);
  },
);
