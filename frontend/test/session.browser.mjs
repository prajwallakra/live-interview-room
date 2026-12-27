// Run after both builds with a local TEST_MONGO_PORT and playwright-core available.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import next from "next";

const frontend = createRequire(import.meta.url);
const backend = createRequire(new URL("../../backend/package.json", import.meta.url));
const { chromium } = frontend("playwright-core");
const mongoose = backend("mongoose");
const express = backend("express");
const User = backend("./dist/modules/authentication/models/user.model.js").default;
const Interview = backend("./dist/modules/interview-management/models/interview.model.js").default;
const { createInterview } = backend("./dist/modules/interview-management/services/interview.service.js");
const { attachRooms } = backend("./dist/modules/candidate-joining/sockets/room.socket.js");

test("interviewer tabs, invitation routing and independent guest sessions", async (t) => {
  const port = process.env.TEST_MONGO_PORT;
  assert.match(port || "", /^\d{1,5}$/);
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.JWT_EXPIRES_IN = "1h";
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/tabs_test_" + new mongoose.Types.ObjectId());
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const password = randomBytes(24).toString("hex");
  const owner = await User.create({
    name: "Alex",
    email: "alex@example.test",
    passwordHash: await backend("bcrypt").hash(password, 4),
    emailVerified: true,
    authProviders: ["local"],
  });
  const web = next({ dev: false, dir: fileURLToPath(new URL("../", import.meta.url)) });
  await web.prepare();
  const server = createServer(web.getRequestHandler());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await web.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  process.env.CLIENT_URL = origin;
  const app = express();
  app.use(backend("cors")({ origin }));
  app.use(express.json());
  app.use("/api/auth", backend("./dist/modules/authentication/routes/auth.routes.js").default);
  app.use(
    "/api/interviews",
    backend("./dist/modules/interview-management/routes/interview.routes.js").default,
  );
  app.use(
    "/api/invites",
    backend("./dist/modules/candidate-joining/routes/admission.routes.js").default,
  );
  const api = createServer(app);
  const rooms = attachRooms(api);
  app.locals.rooms = rooms;
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => rooms.close());
  const apiOrigin = "http://127.0.0.1:" + api.address().port;
  const create = (id) =>
    createInterview(String(id), {
      title: "Pairing",
      problemStatement: "Implement a queue",
      durationMinutes: 30,
      programmingLanguage: "Python",
    });
  const own = await create(owner._id);
  const other = await create(new mongoose.Types.ObjectId());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--disable-dev-shm-usage"],
  });
  t.after(() => browser.close());
  const context = await browser.newContext();
  context.setDefaultTimeout(15000);
  let admissions = 0;
  let failPath = "";
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === failPath) {
      return route.fulfill({
        status: failPath.endsWith("resolve") ? 401 : 503,
        headers: { "Access-Control-Allow-Origin": origin },
        json: { success: false, message: "Temporary error" },
      });
    }
    if (url.pathname === "/api/invites/join" && route.request().method() === "POST") admissions++;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/")) {
      return route.continue({ url: apiOrigin + url.pathname + url.search });
    }
    return url.origin === origin ? route.continue() : route.abort();
  });
  const open = async (url) => {
    const page = await context.newPage();
    await page.goto(url);
    return page;
  };
  const dashboard = async (page) => page.getByRole("heading", { name: "Dashboard" }).waitFor();
  const session = (page) => page.evaluate(() => localStorage.getItem("interview.accessToken"));
  const first = await open(origin + "/login");
  await first.locator("input[name=email]").fill(owner.email);
  await first.locator("#password").fill(password);
  await first.getByRole("button", { name: "Sign in", exact: true }).click();
  await dashboard(first);
  await t.test("dashboard creation, invitation replacement, cancellation and pagination", async () => {
    const start = first.getByRole("button", { name: "Create Interview", exact: true });
    await start.click();
    const dialog = first.getByRole("dialog");
    await dialog.getByLabel("Interview title").fill("Frontend exercise");
    await dialog.getByLabel("Problem statement").fill("Implement a search field");
    await dialog.getByLabel("Programming language").selectOption("TypeScript");
    await dialog.getByRole("button", { name: "Create Interview" }).click();
    const original = await dialog.getByLabel("Candidate invitation link").inputValue();
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await dialog.getByText(/Link copied|Link selected/).waitFor();
    await dialog.getByText("Open Interview").click();
    await first.getByText("Implement a search field").waitFor();
    assert.equal(await Interview.countDocuments({ title: "Frontend exercise" }), 1);
    await first.setViewportSize({ width: 375, height: 820 });
    first.once("dialog", (prompt) => prompt.accept());
    await first.getByText("Generate replacement link").click();
    await first.getByText(/New invitation created/).waitFor();
    const fresh = await first
      .getByLabel("Candidate invitation link")
      .filter({ visible: true })
      .inputValue();
    assert.ok(fresh !== original);
    assert.ok(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    first.once("dialog", (prompt) => prompt.accept());
    await first.getByRole("button", { name: "Cancel interview" }).click();
    await first.getByText("Invitation revoked").waitFor();
    assert.equal(
      await first.getByLabel("Candidate invitation link").filter({ visible: true }).count(),
      0,
    );
    const ended = await create(owner._id);
    await Interview.updateOne({ _id: ended.id }, { status: "ended" });
    await Promise.all(Array.from({ length: 5 }, () => create(owner._id)));
    await first.getByText("Back to interviews").click();
    await dashboard(first);
    assert.equal(await first.getByRole("dialog").count(), 0);
    await first.getByRole("button", { name: "Next" }).click();
    await first.getByRole("heading", { name: "Frontend exercise", level: 2 }).waitFor();
    await first.getByRole("button", { name: /Ended/ }).click();
    assert.ok(await first.getByRole("button", { name: "Replay unavailable" }).isDisabled());
    await first.getByRole("button", { name: /Live/ }).click();
    await first.getByText("No interviews in this view").waitFor();
    await first.setViewportSize({ width: 1280, height: 820 });
  });
  const saved = await session(first);
  assert.ok(saved);
  const host = await open(own.invitationLink);
  await host.getByText("Connected as interviewer.").waitFor();
  assert.equal(new URL(host.url()).pathname, "/interviews/" + own.id);
  assert.equal((await Interview.findById(own.id)).consumedAt, undefined);
  await host.close();
  await t.test("existing owner details update on admission without a reload", async () => {
    const item = await create(owner._id);
    const details = await open(item.invitationLink);
    await details.getByText("Connected as interviewer.").waitFor();
    await details.getByText("Not admitted").waitFor();
    const result = await fetch(apiOrigin + "/api/invites/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: item.invitationLink.split("/").pop(),
        displayName: "Jordan",
        guestToken: randomBytes(32).toString("base64url"),
      }),
    });
    assert.equal(result.status, 201);
    await details.getByText("Jordan").waitFor();
    await details.getByText("Candidate admitted").waitFor();
    assert.equal(await details.getByText("Generate replacement link").count(), 0);
    assert.ok((await session(details)) === saved);
    await details.close();
  });
  await first.close();
  const restored = await open(origin + "/dashboard");
  await dashboard(restored);
  await restored.reload();
  await dashboard(restored);
  assert.ok((await session(restored)) === saved);
  const invalid = await open(origin + "/join/invalid");
  await invalid.locator("main").getByRole("alert").waitFor();
  assert.ok((await session(invalid)) === saved);
  await invalid.close();
  failPath = "/api/invites/resolve";
  const denied = await open(other.invitationLink);
  await denied.locator("main").getByRole("alert").waitFor();
  assert.ok((await session(denied)) === saved);
  await denied.close();
  failPath = "/api/auth/me";
  await restored.reload();
  await restored.locator("main").getByRole("alert").waitFor();
  assert.ok((await session(restored)) === saved);
  failPath = "";
  await restored.getByText("Retry").click();
  await dashboard(restored);
  const guest = await open(other.invitationLink);
  await guest.getByLabel("Display name").fill("Alex");
  await guest.getByRole("button", { name: "Join interview" }).click();
  await guest.getByText(/Wait for the interviewer/).waitFor();
  assert.equal(new URL(guest.url()).pathname, "/room/" + other.id);
  await guest.reload();
  await guest.getByText(/Wait for the interviewer/).waitFor();
  assert.equal(admissions, 1);
  await Interview.updateOne({ _id: other.id }, { guestExpiresAt: new Date(0) });
  await guest.reload();
  await guest.getByText(/session expired/).waitFor();
  assert.ok((await session(guest)) === saved);
  const second = await open(origin + "/dashboard");
  await dashboard(second);
  await restored.getByLabel("Account menu").click();
  await restored.getByRole("button", { name: "Sign out" }).click();
  await second.waitForURL(origin + "/login");
  assert.equal(await session(second), null);
  const anonymous = await open(own.invitationLink);
  await anonymous.getByLabel("Display name").fill("Sam");
  await anonymous.getByRole("button", { name: "Join interview" }).click();
  await anonymous.getByText(/Wait for the interviewer/).waitFor();
  assert.equal(admissions, 2);
  const expired = backend("jsonwebtoken").sign({ sub: String(owner.id) }, process.env.JWT_SECRET, {
    expiresIn: -1,
  });
  await second.evaluate((value) => localStorage.setItem("interview.accessToken", value), expired);
  await second.goto(origin + "/dashboard");
  await second.waitForURL(origin + "/login");
  assert.equal(await session(second), null);
  await anonymous.reload();
  await anonymous.getByText(/Wait for the interviewer/).waitFor();
  assert.equal(admissions, 2);

  await t.test(
    "lost response recovers on reload without changing the session or exposing the problem",
    async () => {
      const item = await create(owner._id);
      const page = await open(item.invitationLink);
      await page.setViewportSize({ width: 375, height: 812 });
      const field = page.getByLabel("Display name");
      await field.fill("   ");
      const submit = page.getByRole("button", { name: "Join interview" });
      await submit.click();
      await page.getByText(/Enter a display name/).waitFor();
      assert.equal(admissions, 2);
      await page.route(
        "**/api/invites/join",
        async (route) => {
          const response = await route.fetch({ url: apiOrigin + "/api/invites/join" });
          assert.equal(response.status(), 201);
          assert.deepEqual(Object.keys((await response.json()).data).sort(), [
            "expiresAt",
            "interviewId",
          ]);
          await route.abort("failed");
        },
        { times: 1 },
      );
      await field.fill(" Taylor ");
      await submit.click();
      await page.getByText(/Connection interrupted/).waitFor();
      const before = await Interview.findById(item.id).select("+guestHash").lean();
      assert.equal(before.candidateName, "Taylor");
      assert.ok(before.consumedAt);
      const denied = await open(item.invitationLink);
      await denied.locator("main").getByRole("alert").waitFor();
      await denied.close();
      await page.reload();
      await page.getByText("Waiting for interviewer").waitFor();
      await page.getByText("Taylor").waitFor();
      await page.getByText("Pairing").waitFor();
      await page.getByText("30 minutes").waitFor();
      assert.equal(new URL(page.url()).pathname, "/room/" + item.id);
      assert.ok(!(await page.locator("main").innerText()).includes("Implement a queue"));
      assert.ok(
        await page.evaluate((id) => {
          const key = sessionStorage.getItem("interview.guest." + id);
          return (
            !!key &&
            !location.href.includes(key) &&
            !JSON.stringify(localStorage).includes(key) &&
            !Object.keys(sessionStorage).some((k) => k.startsWith("interview.pending.")) &&
            document.documentElement.scrollWidth <= innerWidth
          );
        }, item.id),
      );
      await page.reload();
      await page.getByText("Taylor").waitFor();
      const after = await Interview.findById(item.id).select("+guestHash").lean();
      assert.ok(before.guestHash === after.guestHash);
      assert.deepEqual(before.guestExpiresAt, after.guestExpiresAt);
      assert.deepEqual(before.consumedAt, after.consumedAt);
      await page.close();
    },
  );
  await t.test("blocked session storage leaves invitation unused", async () => {
    const item = await create(owner._id);
    const page = await open(item.invitationLink);
    await page.getByLabel("Display name").fill("Lee");
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("Blocked", "QuotaExceededError");
      };
    });
    await page.getByRole("button", { name: "Join interview" }).click();
    await page.getByText(/Allow session storage/).waitFor();
    assert.equal((await Interview.findById(item.id)).consumedAt, undefined);
    await page.close();
  });
});
