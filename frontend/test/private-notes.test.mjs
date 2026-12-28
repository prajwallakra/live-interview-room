import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createNoteSession, createTimelineSession } from "../src/features/private-notes/services/note-session.ts";

const original = { content: "original", version: "v1" };

async function setup(t, initial = original) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const writes = [];
  const server = { note: initial, reads: 0, authenticated: true };
  const api = {
    authorized: () => server.authenticated,
    error: (error) => error.message === "412" ? "conflict" : "network",
    async read() {
      server.reads++;
      return server.note;
    },
    async save(content, version) {
      writes.push(["PUT", content, version]);
      if (version !== server.note?.version) throw new Error("412");
      server.note = { content, version: "v" + (writes.length + 1) };
      return server.note;
    },
    async remove(version) {
      writes.push(["DELETE", version]);
      if (version !== server.note?.version) throw new Error("412");
      server.note = null;
    },
  };
  let state;
  const session = createNoteSession(api, (next) => { state = next; });
  await session.load();
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { api, session, server, writes, tick, state: () => state };
}

test("800 ms debounce coalesces rapid edits and skips unchanged text", async (t) => {
  const { session, tick, writes } = await setup(t, null);
  session.edit("a");
  await tick(700);
  session.edit("abc");
  await tick(799);
  assert.equal(writes.length, 0);
  await tick(1);
  session.edit("abc");
  await tick(1000);
  assert.deepEqual(writes, [["PUT", "abc", undefined]]);
});

test("a slow acknowledgement cannot replace newer input, including an undo", async (t) => {
  const { session, api, writes, tick, state } = await setup(t);
  const gate = Promise.withResolvers();
  const save = api.save;
  api.save = async (...args) => {
    const note = await save(...args);
    await gate.promise;
    return note;
  };
  session.edit("a");
  await tick(800);
  session.edit("b");
  session.edit("original");
  await tick(1200);
  assert.equal(writes.length, 1);
  gate.resolve();
  await settle();
  assert.equal(state().draft, "original");
  assert.deepEqual(writes, [["PUT", "a", "v1"], ["PUT", "original", "v2"]]);
});

test("an offline save checks the baseline before retrying the newest draft", async (t) => {
  const { session, api, server, tick, writes, state } = await setup(t);
  const save = api.save;
  api.save = async () => { throw new Error("offline"); };
  session.edit("first");
  await tick(800);
  assert.equal(state().action, "failed");
  session.edit("latest");
  api.save = save;
  await tick(2000);
  assert.equal(server.reads, 2);
  assert.deepEqual(writes, [["PUT", "latest", "v1"]]);
  assert.equal(state().saved.content, "latest");
});

test("lost acknowledgement is reconciled without duplicating the write", async (t) => {
  const { session, api, tick, writes, state } = await setup(t, null);
  const save = api.save;
  api.save = async (...args) => {
    await save(...args);
    throw new Error("lost reply");
  };
  session.edit("created");
  await tick(800);
  session.retry();
  await tick(5000);
  assert.equal(writes.length, 1);
  assert.equal(state().saved.content, "created");
  assert.equal(state().action, "idle");
});

test("conflict pauses writes until comparison and explicit choice, including remote deletion", async (t) => {
  const { session, server, state, writes, tick } = await setup(t);
  server.note = { content: "other tab", version: "v2" };
  session.edit("mine");
  await tick(800);
  assert.equal(state().action, "conflict");
  await session.compare();
  assert.equal(state().remote.content, "other tab");
  assert.equal(state().draft, "mine");
  session.edit("merged");
  await tick(5000);
  assert.equal(writes.length, 1);
  session.resolve(true);
  await settle();
  assert.deepEqual(writes[1], ["PUT", "merged", "v2"]);
  server.note = null;
  session.edit("new");
  await tick(800);
  await session.compare();
  assert.equal(state().draft, "new");
  assert.equal(state().remote, null);
  session.resolve(false);
  await tick(5000);
  assert.equal(state().draft, "");
  assert.equal(server.note, null);
});

test("deletion cancels the debounce and cannot resubmit a stale draft", async (t) => {
  const { session, tick, writes, server } = await setup(t);
  session.edit("pending");
  session.pauseForDelete();
  await tick(1000);
  session.finishDelete(true);
  await tick(5000);
  assert.deepEqual(writes, [["DELETE", "v1"]]);
  assert.equal(server.note, null);
});

test("deletion waits for the in-flight version and reconciles a lost delete reply", async (t) => {
  const { api, session, state, writes, tick } = await setup(t);
  const gate = Promise.withResolvers();
  const save = api.save;
  const remove = api.remove;
  api.save = async (...args) => {
    await gate.promise;
    return save(...args);
  };
  api.remove = async (version) => {
    await remove(version);
    throw new Error("lost");
  };
  session.edit("sent");
  await tick(800);
  session.edit("queued");
  session.pauseForDelete();
  session.finishDelete(true);
  assert.equal(state().deleting, true);
  gate.resolve();
  await settle();
  await tick(2000);
  assert.deepEqual(writes, [["PUT", "sent", "v1"], ["DELETE", "v2"]]);
  assert.equal(state().saved, null);
  assert.equal(state().draft, "");
});

test("unmount flushes once", async (t) => {
  const { session, writes, tick } = await setup(t);
  session.edit("leaving");
  session.close();
  await tick(1000);
  assert.deepEqual(writes, [["PUT", "leaving", "v1"]]);
});

test("a changed login blocks delayed writes and the unmount flush", async (t) => {
  const { session, server, writes, tick } = await setup(t);
  session.edit("private");
  server.authenticated = false;
  await tick(800);
  session.close();
  assert.equal(writes.length, 0);
});

test("a lost first save response followed by deletion in another tab cannot recreate notes", async (t) => {
  const { session, api, server, state, writes, tick } = await setup(t, null);
  const save = api.save;
  api.save = async (...args) => {
    await save(...args);
    throw new Error("response lost");
  };
  session.edit("first draft");
  await tick(800);
  assert.equal(state().action, "failed");
  api.save = save;
  await api.remove(server.note.version);
  session.edit("newer local draft");
  await tick(2000);
  assert.equal(server.note, null);
  assert.equal(writes.length, 2);
  assert.equal(state().action, "conflict");
  assert.equal(state().draft, "newer local draft");
  assert.equal(state().remote, null);
});

test("a queued deletion cannot take over a recreated note with identical text", async (t) => {
  const { session, api, server, state, tick } = await setup(t);
  const gate = Promise.withResolvers();
  const save = api.save;
  api.save = async (...args) => {
    await save(...args);
    await gate.promise;
    throw new Error("reply lost");
  };
  session.edit("shared wording");
  await tick(800);
  session.pauseForDelete();
  session.finishDelete(true);
  await api.remove(server.note.version);
  await save("shared wording");
  const recreated = server.note;
  gate.resolve();
  await settle();
  await tick(2000);
  assert.deepEqual(server.note, recreated);
  assert.equal(state().action, "conflict");
});

async function timelineFixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = {
    version: "v1",
    entries: ["a", "b"].map((id, i) => ({
      id, content: id, updatedAt: "v1", phase: "live", remainingMs: 90000 - i * 1000,
    })),
  };
  const writes = [];
  const ids = new Set();
  let revision = 1;
  function commit(version) {
    if (version !== server.version) throw new Error("412");
    server.version = "v" + ++revision;
  }
  const api = {
    get: async () => structuredClone(server),
    async save(_, id, content, version) {
      writes.push(["PUT", id, content, version]);
      commit(version);
      Object.assign(server.entries.find(e => e.id === id), { content, updatedAt: server.version });
      return structuredClone(server);
    },
    async remove(_, id, version) {
      writes.push(["DELETE", id, version]);
      commit(version);
      server.entries = server.entries.filter(e => e.id !== id);
      return structuredClone(server);
    },
    async add(_, content, key, version) {
      writes.push(["POST", key, version]);
      if (!ids.has(key)) {
        commit(version);
        ids.add(key);
        server.entries.push({ id: key, content, updatedAt: server.version });
      }
      return structuredClone(server);
    },
  };
  let authorized = true;
  const queue = createTimelineSession("room", api, () => authorized,
    error => error.message === "404" ? "unavailable" :
      error.message === "412" ? "conflict" : error.message === "413" ? "limit" : "network",
    () => {});
  const initial = await queue.refresh(new AbortController().signal);
  const states = {};
  const [a, b] = initial.entries.map(entry => {
    const editor = createNoteSession(queue.editor(entry.id), state => { states[entry.id] = state; });
    editor.load({ ...entry, version: initial.version });
    return editor;
  });
  const tick = async ms => { t.mock.timers.tick(ms); await settle(); };
  return { server, api, queue, states, a, b, writes, tick, logout: () => { authorized = false; } };
}

test("separate debounce deadlines serialize against the newest tag without changing capture times", async t => {
  const { a, b, server, api, tick, states, writes } = await timelineFixture(t);
  const gate = Promise.withResolvers();
  const save = api.save;
  api.save = async (...args) => {
    const result = await save(...args);
    await gate.promise;
    return result;
  };
  a.edit("first");
  await tick(400);
  b.edit("second");
  await tick(400);
  assert.equal(states.b.action, "idle");
  a.edit("newer");
  await tick(800);
  assert.equal(writes.length, 1);
  gate.resolve();
  await settle();
  assert.deepEqual(writes, [
    ["PUT", "a", "first", "v1"], ["PUT", "b", "second", "v2"], ["PUT", "a", "newer", "v3"],
  ]);
  assert.equal(states.a.draft, "newer");
  assert.equal(states.b.draft, "second");
  assert.deepEqual(server.entries.map(e => e.remainingMs), [90000, 89000]);
});

test("412 rebases unrelated writes and pauses only the conflicting editor", async t => {
  const { a, b, api, tick, states, server } = await timelineFixture(t);
  await api.save("room", "b", "external", "v1");
  a.edit("local a");
  b.edit("local b");
  await tick(800);
  assert.equal(states.b.action, "conflict");
  assert.equal(states.b.draft, "local b");
  assert.equal(states.a.saved.content, "local a");
  await b.compare();
  a.edit("another change");
  await tick(800);
  b.resolve(true);
  await settle();
  assert.deepEqual(server.entries.map(e => e.content), ["another change", "local b"]);
});

test("network failure does not block another draft and recovery uses the latest tag", async t => {
  const { a, b, api, states, tick, writes } = await timelineFixture(t);
  const save = api.save;
  api.save = async () => { api.save = save; throw new Error("offline"); };
  a.edit("offline");
  b.edit("online");
  await tick(800);
  assert.equal(states.a.action, "failed");
  assert.equal(states.b.saved.content, "online");
  a.edit("latest");
  await tick(2000);
  assert.deepEqual(writes.at(-1), ["PUT", "a", "latest", "v2"]);
});

test("lost POST response uses the original UUID across intervening saves", async t => {
  const { queue, api, server, writes, a, tick } = await timelineFixture(t);
  const add = api.add;
  api.add = async (...args) => {
    await add(...args);
    api.add = add;
    throw new Error("response lost");
  };
  await assert.rejects(queue.add("once"), /response lost/);
  a.edit("unrelated");
  await tick(800);
  await queue.add("once");
  const keys = writes.filter(w => w[0] === "POST").map(w => w[1]);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.equal(server.entries.length, 3);
  await queue.add("new note");
  assert.notEqual(writes.at(-1)[1], keys[0]);
});

test("deleted targets cannot be restored when another draft refreshes the timeline", async t => {
  const { a, b, api, server, tick, states } = await timelineFixture(t);
  await api.remove("room", "b", "v1");
  a.edit("save this");
  b.edit("keep for review");
  await tick(800);
  await b.compare();
  assert.equal(states.b.remote, null);
  b.resolve(true);
  await tick(2000);
  assert.equal(states.b.action, "conflict");
  assert.equal(states.b.draft, "keep for review");
  assert.deepEqual(server.entries.map(e => e.content), ["save this"]);
});

test("delete cancels only its own debounce and cannot replay after another save", async t => {
  const { a, b, tick, writes } = await timelineFixture(t);
  a.edit("discard");
  b.edit("keep");
  a.pauseForDelete();
  a.finishDelete(true);
  await tick(3000);
  assert.deepEqual(writes, [["DELETE", "a", "v1"], ["PUT", "b", "keep", "v2"]]);
});

test("aggregate rejection preserves draft, allows shortening and avoids automatic retry", async t => {
  const { a, api, tick, states } = await timelineFixture(t);
  const save = api.save;
  api.save = async () => { api.save = save; throw new Error("413"); };
  a.edit("too long");
  await tick(800);
  await tick(3000);
  assert.equal(states.a.action, "limit");
  assert.equal(states.a.draft, "too long");
  a.edit("ok");
  await tick(800);
  assert.equal(states.a.saved.content, "ok");
});

test("queued operations recheck the owner before dispatch", async t => {
  const { a, b, tick, api, logout, writes } = await timelineFixture(t);
  const save = api.save;
  api.save = async (...args) => { const result = await save(...args); logout(); return result; };
  a.edit("first");
  b.edit("never sent");
  await tick(800);
  assert.equal(writes.length, 1);
});

test("503 leaves the creation key intact until success or explicit discard", async t => {
  const { queue, api, writes } = await timelineFixture(t);
  const add = api.add;
  const keys = [];
  api.add = async (_, content, key) => {
    keys.push(key);
    throw new Error("503");
  };
  await assert.rejects(queue.add("first"), /503/);
  await assert.rejects(queue.add("first"), /503/);
  assert.equal(keys[0], keys[1]);
  queue.discardCreation();
  api.add = add;
  await queue.add("different");
  assert.notEqual(writes[0][1], keys[0]);
});

test("a late size rejection must not cancel the debounce of a newer shorter draft", async t => {
  const { a, api, states, tick, server } = await timelineFixture(t);
  const gate = Promise.withResolvers();
  const save = api.save;
  api.save = async () => {
    api.save = save;
    await gate.promise;
    throw new Error("413");
  };
  a.edit("over the timeline limit");
  await tick(800);
  a.edit("ok");
  gate.resolve();
  await settle();
  await tick(800);
  assert.equal(states.a.draft, "ok");
  assert.equal(server.entries[0].content, "ok");
});

test("a queued delete still runs if the previous edit exceeds the timeline limit", async t => {
  const { a, api, tick, writes } = await timelineFixture(t);
  const gate = Promise.withResolvers();
  api.save = async () => { await gate.promise; throw new Error("413"); };
  a.edit("rejected");
  await tick(800);
  a.pauseForDelete();
  a.finishDelete(true);
  gate.resolve();
  await settle();
  assert.deepEqual(writes, [["DELETE", "a", "v1"]]);
});

test("parent access loss stops the rest of the shared queue", async t => {
  const { a, b, api, tick } = await timelineFixture(t);
  let calls = 0;
  api.save = async () => { calls++; throw new Error("404"); };
  a.edit("first");
  b.edit("second");
  await tick(800);
  assert.equal(calls, 1);
});
