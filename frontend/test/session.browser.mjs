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
const { interviewClock } = backend("./dist/modules/interview-timer/utils/deadline.js");
const { flushDocuments } = backend("./dist/modules/live-collaboration/sockets/document.socket.js");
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
  const email = "alex@example.test";
  process.env.EMAIL_PROVIDER = "brevo";
  process.env.OTP_SECRET = randomBytes(32).toString("hex");
  process.env.BREVO_API_KEY = randomBytes(32).toString("hex");
  process.env.BREVO_SENDER_EMAIL = "sender@example.test";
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
  let rooms = attachRooms(api);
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
  const routeLocal = (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === failPath) {
      return route.fulfill({
        status: failPath.endsWith("resolve") ? 401 : 503,
        headers: { "Access-Control-Allow-Origin": origin },
        json: { success: false, message: "Temporary error" },
      });
    }
    if (
      url.pathname === "/api/invites/join" &&
      route.request().method() === "POST" &&
      route.request().frame().page().context() === context
    )
      admissions++;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/")) {
      return route.continue({ url: apiOrigin + url.pathname + url.search });
    }
    return url.origin === origin ? route.continue() : route.abort();
  };
  async function routeTestServer(target) {
    await target.route("**/*", routeLocal);
    // HTTP routing doesn't redirect the Socket.IO WebSocket upgrade.
    await target.addInitScript((api) => {
      window.WebSocket = class extends WebSocket {
        constructor(url, protocols) {
          const dest = new URL(url, location.href);
          if (dest.pathname.startsWith("/socket.io/")) {
            dest.protocol = "ws:";
            dest.host = new URL(api).host;
          }
          super(dest.href, protocols);
        }
      };
    }, apiOrigin);
  }
  await routeTestServer(context);
  const open = async (url) => {
    const page = await context.newPage();
    await page.goto(url);
    return page;
  };
  const dashboard = async (page) => page.getByRole("heading", { name: "Dashboard" }).waitFor();
  const session = (page) => page.evaluate(() => localStorage.getItem("interview.accessToken"));
  const first = await open(origin + "/register");
  await t.test("register and verify through the real API with local email capture", async (t) => {
    let code;
    const originalFetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url !== "https://api.brevo.com/v3/smtp/email") return originalFetch(url, options);
      const mail = JSON.parse(options.body);
      assert.equal(mail.to[0].email, email);
      code = mail.textContent.match(/\b\d{6}\b/)?.[0];
      return new Response(null, { status: 201 });
    });
    await first.locator("input[name=name]").fill("Alex");
    await first.locator("input[name=email]").fill(email);
    await first.locator("#password").fill(password);
    await first.getByRole("button", { name: "Create account", exact: true }).click();
    await first.waitForURL("**/verify-email");
    assert.ok(code);
    await first.locator('input[autocomplete="one-time-code"]').fill(code);
    await first.getByRole("button", { name: "Verify email", exact: true }).click();
    await first.waitForURL("**/login");
  });
  const owner = await User.findOne({ email, emailVerified: true }).orFail();
  const own = await create(owner._id);
  await first.locator("input[name=email]").fill(owner.email);
  await first.locator("#password").fill(password);
  await first.getByRole("button", { name: "Sign in", exact: true }).click();
  await dashboard(first);
  await t.test("dashboard creation, invitation replacement, cancellation and pagination", async (t) => {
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
    await first.getByText("The problem statement will appear when the interview starts.").waitFor();
    assert.equal(await first.getByText("Implement a search field").count(), 0);
    assert.equal(await Interview.countDocuments({ title: "Frontend exercise" }), 1);
    await first.setViewportSize({ width: 375, height: 820 });
    const input = first.getByLabel("Candidate invitation link");
    assert.ok((await input.inputValue()) === original);
    await first.getByRole("button", { name: "Copy", exact: true }).click();
    await first.getByText(/Link copied|Link selected/).waitFor();
    first.once("dialog", (prompt) => prompt.accept());
    await first.getByText("Regenerate link").click();
    await dialog.getByText("New invitation created").waitFor();
    const fresh = await dialog.getByLabel("Candidate invitation link").inputValue();
    assert.ok(fresh !== original);
    const originalFetch = globalThis.fetch;
    let sent = false;
    const stub = t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url !== "https://api.brevo.com/v3/smtp/email") return originalFetch(url, options);
      const payload = JSON.parse(options.body);
      sent =
        payload.to[0].email === "candidate@example.test" &&
        payload.textContent.includes(fresh) &&
        !payload.textContent.includes(original);
      return new Response(null, { status: 201 });
    });
    await dialog.getByLabel("Candidate email").fill("candidate@example.test");
    await dialog.getByRole("button", { name: "Send Invitation" }).click();
    await dialog.getByText(/Invitation queued for/).waitFor();
    assert.ok(sent);
    stub.mock.restore();
    await dialog.getByRole("button", { name: "Done" }).click();
    assert.ok((await input.inputValue()) === fresh);
    await first.reload();
    assert.ok((await input.inputValue()) === fresh);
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
    await first.getByRole("link", { name: "Back to interviews" }).click();
    await dashboard(first);
    assert.equal(await first.getByRole("dialog").count(), 0);
    await first.getByRole("button", { name: "Next" }).click();
    await first.getByRole("heading", { name: "Frontend exercise", level: 2 }).waitFor();
    await first.getByRole("button", { name: /Ended/ }).click();
    assert.ok(await first.getByRole("button", { name: "Replay unavailable" }).isDisabled());
    await first.getByRole("button", { name: /Live/ }).click();
    await first.getByText("No interviews in this view").waitFor();
    await first.getByRole("button", { name: /^All/ }).click();
    await first.getByLabel("From", { exact: true }).fill("2040-01-01");
    await first.getByLabel("To", { exact: true }).fill("2040-01-01");
    await first.getByRole("button", { name: "Apply dates" }).click();
    await first.getByText("No interviews in this view").waitFor();
    await first.getByRole("button", { name: "Clear", exact: true }).click();
    await first.getByRole("button", { name: "Next" }).click();
    await first.getByRole("button", { name: "Delete Frontend exercise" }).click();
    await dialog.getByRole("button", { name: "Keep interview" }).click();
    await first.getByRole("button", { name: "Delete Frontend exercise" }).click();
    await dialog.getByRole("button", { name: "Delete interview", exact: true }).click();
    await first.getByText(/Interview removed/).waitFor();
    await first.reload();
    await first.getByText(/Showing 1/).waitFor();
    await first.getByRole("button", { name: "Next" }).click();
    await first.getByText(/Showing 7/).waitFor();
    assert.equal(await first.getByRole("heading", { name: "Frontend exercise" }).count(), 0);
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
    assert.equal(await details.getByText("Regenerate link").count(), 0);
    assert.ok((await session(details)) === saved);
    await details.close();
  });
  await t.test(
    "owner starts and ends the interview across separate candidate and owner browsers",
    async (t) => {
      const details = await open(origin + "/dashboard");
      await dashboard(details);
      await details.getByRole("button", { name: "Create Interview", exact: true }).click();
      const dialog = details.getByRole("dialog");
      const title = "Shared queue";
      const problemStatement = "Implement a queue";
      await dialog.getByLabel("Interview title").fill(title);
      await dialog.getByLabel("Problem statement").fill(problemStatement);
      await dialog.getByLabel("Programming language").selectOption("TypeScript");
      await dialog.getByRole("button", { name: "Create Interview" }).click();
      const invitationLink = await dialog.getByLabel("Candidate invitation link").inputValue();
      await dialog.getByRole("button", { name: "Copy", exact: true }).click();
      await dialog.getByText(/Link copied|Link selected/).waitFor();
      await dialog.getByText("Open Interview").click();
      await details.waitForURL("**/interviews/*");
      const item = {
        id: new URL(details.url()).pathname.split("/").pop(),
        title,
        problemStatement,
        invitationLink,
      };
      const visitor = await browser.newContext();
      visitor.setDefaultTimeout(15000);
      t.after(async () => {
        await visitor.close();
        await details.close();
      });
      await routeTestServer(visitor);
      const candidate = await visitor.newPage();
      const errors = [];
      let expectingSaveFailure = false;
      for (const page of [candidate, details]) {
        page.on("pageerror", (error) => errors.push(error.message.slice(0, 160)));
        page.on("console", (entry) => {
          if (
            expectingSaveFailure &&
            page === details &&
            entry.text().includes("503") &&
            entry.location().url.endsWith("/end")
          )
            return;
          if (
            entry.type() === "error" ||
            /could not create web worker|falling back to loading web worker|hydration/i.test(
              entry.text(),
            )
          )
            errors.push(
              entry
                .text()
                .replace(/https?:\/\/\S+|wss?:\/\/\S+/g, "[url]")
                .slice(0, 160),
            );
        });
      }
      t.after(() => assert.deepEqual(errors, []));
      await candidate.goto(item.invitationLink);
      await details.getByText("Connected as interviewer.").waitFor();
      const start = details.getByRole("button", { name: "Start Interview" });
      assert.ok(await start.isDisabled());
      await candidate.getByLabel("Display name").fill("Riley");
      await candidate.getByRole("button", { name: "Join interview" }).click();
      await candidate.getByText("Waiting for interviewer").waitFor();
      assert.ok(!(await candidate.locator("main").innerText()).includes(item.problemStatement));
      assert.equal(await candidate.locator(".monaco-editor").count(), 0);
      assert.equal(candidate.workers().length, 0);
      assert.equal(await details.getByText(item.problemStatement, { exact: true }).count(), 0);
      const problem = candidate.getByText(item.problemStatement, { exact: true });
      await start.click();
      await problem.waitFor();
      await details.getByText(item.problemStatement, { exact: true }).waitFor();
      const presence = (page, role, status) =>
        page
          .getByRole("listitem")
          .filter({ hasText: role })
          .getByText(status, { exact: true })
          .waitFor();
      for (const page of [details, candidate]) {
        await page.getByRole("heading", { name: item.title, exact: true }).waitFor();
        await presence(page, "Candidate", "Connected");
        await presence(page, "Interviewer", "Connected");
      }
      assert.equal(await candidate.getByLabel("Programming language").count(), 0);
      await t.test("an unadmitted tab cannot open the live workspace", async () => {
        const denied = await visitor.newPage();
        try {
          await denied.addInitScript(
            ({ id, invalid }) => {
              sessionStorage.setItem("interview.guest." + id, invalid);
            },
            { id: item.id, invalid: randomBytes(32).toString("base64url") },
          );
          await denied.goto(candidate.url());
          await denied.getByRole("heading", { name: "Unable to join" }).waitFor();
          assert.equal(await denied.locator(".monaco-editor").count(), 0);
          assert.equal(await denied.getByText(item.problemStatement, { exact: true }).count(), 0);
        } finally {
          await denied.close();
        }
      });
      const countdown = (page) => page.getByRole("timer", { name: "Interview time remaining" });
      const secondsLeft = async (page) => {
        const value = await countdown(page).innerText();
        assert.match(value, /^(?:\d{2}:)?\d{2}:\d{2}$/);
        return value.split(":").reduce((total, part) => total * 60 + Number(part), 0);
      };
      const select = details.getByLabel("Programming language");
      assert.equal(await candidate.getByRole("button", { name: "End Interview" }).count(), 0);
      assert.equal(new URL(candidate.url()).pathname, "/room/" + item.id);
      await t.test(
        "shared Monaco syncs both directions, remounts and reconnects",
        async (editorTest) => {
          const region = candidate.getByRole("region", { name: "Shared code editor" });
          const editor = region.locator(".monaco-editor");
          await editor.waitFor();
          await details.locator(".monaco-editor").waitFor();
          const source = "const value: number = true;";
          const starter = backend("./dist/modules/live-collaboration/utils/starter-code.js").starterCode(
            "TypeScript",
          );
          await region.getByText(starter.length + " characters", { exact: true }).waitFor();
          await details.getByText(starter.length + " characters", { exact: true }).waitFor();
          await editorTest.test("server clock freezes both editors and restores permissions", async (t) => {
            const pages = [candidate, details];
            const pulse = () => {
              for (const socket of rooms.sockets.sockets.values()) {
                if (socket.data.id === item.id) socket.conn.emit("heartbeat");
              }
            };
            let phase = "running";
            let remaining = 300_000;
            const clock = t.mock.method(interviewClock, "check", (deadline) =>
              phase === "unavailable" ? { state: phase } : { state: phase, serverNow: deadline - remaining },
            );
            try {
              for (const [ms, label] of [[300_000, "5 minutes or less"], [60_000, "Final minute"]]) {
                remaining = ms;
                pulse();
                for (const page of pages) {
                  const announcement = page.getByRole("status").filter({ hasText: label });
                  await announcement.waitFor();
                  assert.equal(await announcement.innerText(), label);
                  assert.equal(await countdown(page).getAttribute("aria-live"), "off");
                  assert.equal(await announcement.getByRole("timer").count(), 0);
                  assert.ok(await secondsLeft(page) <= ms / 1000);
                }
              }
              remaining = 0;
              for (phase of ["uncertain", "unavailable", "expired"]) {
                pulse();
                for (const page of pages) {
                  const label = { uncertain: "Checking time", unavailable: "Timer unavailable", expired: "Time expired" };
                  await page.getByText(label[phase], { exact: true }).waitFor();
                  assert.equal(await countdown(page).innerText(), phase === "expired" ? "00:00" : "--:--");
                  await page.getByText("Editing is paused by the server.").waitFor();
                  assert.ok(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled());
                }
                assert.ok(await select.isDisabled());
                if (phase === "unavailable") {
                  await region.getByRole("button", { name: "Hide editor" }).click();
                  await region.getByRole("button", { name: "Show editor" }).click();
                  await region.getByText("Editing is paused by the server.").waitFor();
                }
              }
            } finally {
              clock.mock.restore();
              pulse();
            }
            for (const page of pages) await page.getByText("Editing live").waitFor();
            assert.ok(await select.isEnabled());
            await candidate.coverage.startJSCoverage();
            pulse();
            const beforeTicks = await secondsLeft(candidate);
            await candidate.waitForTimeout(2300);
            assert.ok(await secondsLeft(candidate) < beforeTicks, "timer ticks between server samples");
            // Chromium omits uncalled functions. Trigger one known editor render as a control.
            const guestPeer = [...rooms.sockets.sockets.values()].find(
              (socket) => socket.data.id === item.id && socket.data.role === "candidate",
            );
            guestPeer.emit("doc:ending", true);
            await region.getByText("Saving final code. Editing is paused.").waitFor();
            // Match the innermost function containing the status label even in minified builds.
            const coverage = await candidate.coverage.stopJSCoverage();
            const chunk = coverage.find((entry) => entry.source?.includes("Editing live"));
            assert.ok(chunk);
            const label = chunk.source.indexOf("Editing live");
            const render = chunk.functions.map((fn) => fn.ranges[0])
              .filter((range) => range.startOffset <= label && range.endOffset > label)
              .sort((a, b) => b.startOffset - a.startOffset)[0];
            pulse();
            await candidate.getByText("Editing live").waitFor();
            assert.equal(render?.count, 1, "timer corrections must not rerender Monaco");
          });
          await editorTest.test("an edit racing a server freeze resyncs before editing resumes", async (t) => {
            await editor.locator(".view-lines").click({ position: { x: 8, y: 8 } });
            const clock = t.mock.method(interviewClock, "check", () => ({ state: "unavailable" }));
            try {
              await candidate.keyboard.insertText("rejected");
              await candidate.getByText(/The shared copy was reloaded/).waitFor();
              await region.getByText("Editing is paused by the server.").waitFor();
              await region.getByText(starter.length + " characters", { exact: true }).waitFor();
              assert.ok(!(await editor.locator(".view-lines").innerText()).includes("rejected"));
            } finally {
              clock.mock.restore();
              for (const socket of rooms.sockets.sockets.values()) {
                if (socket.data.id === item.id) socket.conn.emit("heartbeat");
              }
            }
            await candidate.getByText("Editing live").waitFor();
          });
          await editor.locator(".view-lines").click({ position: { x: 8, y: 8 } });
          await candidate.keyboard.press("Control+a");
          await candidate.keyboard.insertText(source);
          // This counter observes Y.Text, not Monaco's model.
          const length = region.getByText(source.length + " characters", { exact: true });
          await length.waitFor();
          await editor.locator(".squiggly-error").first().waitFor();
          const workerNames = await Promise.all(
            candidate.workers().map((worker) => worker.evaluate(() => self.name)),
          );
          assert.ok(workerNames.includes("monaco-typescript"), JSON.stringify(workerNames));
          await details.getByText(source.length + " characters", { exact: true }).waitFor();
          await details.locator(".view-lines").getByText("value").first().waitFor();
          await editorTest.test(
            "owner changes language without replacing code or resetting undo",
            async () => {
              const before = await editor.locator(".view-lines").innerText();
              await select.selectOption("Python");
              await region.getByText("Python", { exact: true }).waitFor();
              await editor.locator(".squiggly-error").first().waitFor({ state: "detached" });
              assert.equal(await editor.locator(".view-lines").innerText(), before);
              assert.equal(await details.locator(".monaco-editor .view-lines").innerText(), before);
              await select.selectOption("TypeScript");
              await editor.locator(".squiggly-error").first().waitFor();
            },
          );
          // The toolbar operates on Y.UndoManager, exercising Y.Text -> Monaco.
          await region.getByRole("button", { name: "Undo" }).click();
          await region.getByText(starter.length + " characters", { exact: true }).waitFor();
          await editor.locator(".view-lines").getByText("value").first().waitFor({ state: "detached" });
          await region.getByRole("button", { name: "Redo" }).click();
          await length.waitFor();
          await editor.locator(".view-lines").getByText("value").first().waitFor();
          const workers = candidate.workers().length;
          for (let i = 0; i < 3; i++) {
            await region.getByRole("button", { name: "Hide editor" }).click();
            await editor.waitFor({ state: "detached" });
            await region.getByRole("button", { name: "Show editor" }).click();
            await editor.waitFor();
            await length.waitFor();
            assert.equal(await editor.count(), 1);
            await editor.locator(".squiggly-error").first().waitFor();
          }
          assert.ok(candidate.workers().length <= workers);
          await editor.locator(".view-lines").click({ position: { x: 8, y: 8 } });
          await candidate.keyboard.press("End");
          await candidate.keyboard.type("x");
          await candidate.keyboard.press("Control+z");
          await length.waitFor();
          await candidate.keyboard.press("Control+Shift+z");
          const size = (page, n) =>
            page.getByText(source.length + n + " characters", { exact: true }).waitFor();
          await size(details, 1);
          const hostEditor = details.locator(".monaco-editor .view-lines");
          await hostEditor.click({ position: { x: 8, y: 8 } });
          await details.keyboard.press("End");
          await details.keyboard.type("y");
          await size(candidate, 2);
          await candidate.locator(".view-lines").getByText("xy", { exact: true }).first().waitFor();
          await Promise.all([candidate.keyboard.type("a"), details.keyboard.type("b")]);
          await Promise.all([size(details, 4), size(candidate, 4)]);
          assert.equal(await hostEditor.innerText(), await editor.locator(".view-lines").innerText());
          const guest = [...rooms.sockets.sockets.values()].find(
            (s) => s.data.id === item.id && s.data.role === "candidate",
          );
          assert.ok(guest);
          const beforeDisconnect = await secondsLeft(candidate);
          guest.conn.close();
          await editor.waitFor({ state: "detached" });
          await presence(details, "Candidate", "Disconnected");
          await details.keyboard.type("z");
          await presence(details, "Candidate", "Connected");
          await size(candidate, 5);
          const restored = await secondsLeft(candidate);
          assert.ok(restored <= beforeDisconnect);
          assert.ok(Math.abs(restored - await secondsLeft(details)) <= 1);
          assert.equal(await hostEditor.innerText(), await editor.locator(".view-lines").innerText());
        },
      );
      await t.test("extra interviewer tab shares presence and mobile workspace fits", async () => {
        const tab = await open(details.url());
        try {
          await presence(tab, "Candidate", "Connected");
          await select.selectOption("Go");
          await candidate.getByText("Go", { exact: true }).waitFor();
          await tab.waitForFunction(() => document.querySelector("select")?.value === "Go");
        } finally {
          await tab.close();
        }
        await presence(candidate, "Interviewer", "Connected");
        for (const page of [candidate, details]) {
          await page.setViewportSize({ width: 375, height: 800 });
          await page.getByRole("region", { name: "Shared code editor" }).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.setViewportSize({ width: 1280, height: 820 });
        }
      });
      await candidate.getByText("Server changes saved", { exact: true }).waitFor();
      await details.getByText("Server changes saved", { exact: true }).waitFor();
      const persisted = await Interview.findById(item.id)
        .select("+codeSnapshot +snapshotRevision +snapshotSavedAt")
        .orFail();
      assert.equal(persisted.programmingLanguage, "Go");
      assert.ok(
        persisted.codeSnapshot.length && persisted.snapshotRevision && persisted.snapshotSavedAt,
      );
      await t.test(
        "both editors recover after a backend restart with a pending language change",
        async () => {
          const port = api.address().port;
          const before = await candidate.locator(".monaco-editor .view-lines").innerText();
          await select.selectOption("Rust");
          await candidate.getByText("Rust", { exact: true }).waitFor();
          await flushDocuments(rooms);
          await rooms.close();
          // Replace the API listener and its complete registry, keeping only MongoDB.
          const restarted = createServer(app);
          rooms = attachRooms(restarted);
          app.locals.rooms = rooms;
          restarted.listen(port, "127.0.0.1");
          await once(restarted, "listening");
          for (const page of [candidate, details]) {
            await page.getByText("Server changes saved", { exact: true }).waitFor();
            await page.getByText("Editing live", { exact: true }).waitFor();
            await presence(page, "Candidate", "Connected");
            await presence(page, "Interviewer", "Connected");
            assert.equal(await page.locator(".monaco-editor .view-lines").innerText(), before);
          }
          assert.equal(await select.inputValue(), "Rust");
          await candidate.getByText("Rust", { exact: true }).waitFor();
        },
      );
      await Promise.all([candidate.reload(), details.reload()]);
      await candidate.getByText("Rust", { exact: true }).waitFor();
      await details.waitForFunction(() => document.querySelector("select")?.value === "Rust");
      await problem.waitFor();
      await candidate.locator(".monaco-editor").waitFor();
      await candidate
        .getByText("const value: number = true;".length + 5 + " characters", { exact: true })
        .waitFor();
      await details.getByText("Connected as interviewer.").waitFor();
      await t.test(
        "a failed final save pauses both editors and then permits editing and retry",
        async (t) => {
          let release;
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          const fail = t.mock.method(Interview, "updateOne", async () => {
            await gate;
            throw new Error("Injected save interruption");
          });
          expectingSaveFailure = true;
          try {
            await select.selectOption("Python");
            await candidate.getByText("Python", { exact: true }).waitFor();
            details.once("dialog", (dialog) => dialog.accept());
            await details.getByRole("button", { name: "End Interview" }).click();
            for (const page of [details, candidate]) {
              await page.getByText("Saving final code. Editing is paused.").waitFor();
              await page.getByText("Finalizing interview", { exact: true }).waitFor();
              assert.ok(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled());
            }
          } finally {
            fail.mock.restore();
            release();
          }
          await details.getByText(/Could not save the final document/).waitFor();
          expectingSaveFailure = false;
          for (const page of [details, candidate]) await page.getByText("Editing live").waitFor();
          await candidate.locator(".monaco-editor .view-lines").click({ position: { x: 8, y: 8 } });
          await candidate.keyboard.press("Control+a");
          await candidate.keyboard.insertText("print(42)");
          await details.getByText("9 characters", { exact: true }).waitFor();
        },
      );
      details.once("dialog", (dialog) => dialog.accept());
      await details.getByRole("button", { name: "End Interview" }).click();
      await candidate.getByRole("heading", { name: "Interview ended" }).waitFor();
      assert.equal(await problem.count(), 0);
      assert.equal(await candidate.locator(".monaco-editor").count(), 0);
      await details.getByText("Replay unavailable").waitFor();
      assert.equal(await details.locator(".monaco-editor").count(), 0);
      assert.equal(await select.count(), 0);
      const final = await Interview.findById(item.id).select("+codeSnapshot +snapshotRevision").orFail();
      assert.equal(final.status, "ended");
      assert.equal(final.programmingLanguage, "Python");
      assert.ok(final.snapshotRevision > persisted.snapshotRevision);
      const Y = backend("yjs");
      const restored = new Y.Doc();
      Y.applyUpdate(restored, final.codeSnapshot);
      assert.equal(restored.getText("code").toString(), "print(42)");
      restored.destroy();
      assert.ok((await session(details)) === saved);
    },
  );
  await t.test("lost admission response can be recovered after the owner starts", async (t) => {
    const item = await create(owner._id);
    const details = await open(item.invitationLink);
    const visitor = await browser.newContext();
    visitor.setDefaultTimeout(15000);
    t.after(async () => {
      await visitor.close();
      await details.close();
    });
    await routeTestServer(visitor);
    const candidate = await visitor.newPage();
    await candidate.goto(item.invitationLink);
    await details.getByText("Connected as interviewer.").waitFor();
    await candidate.route(
      "**/api/invites/join",
      async (route) => {
        const response = await route.fetch({ url: apiOrigin + "/api/invites/join" });
        assert.equal(response.status(), 201);
        await route.abort("failed");
      },
      { times: 1 },
    );
    await candidate.getByLabel("Display name").fill("Casey");
    await candidate.getByRole("button", { name: "Join interview" }).click();
    await candidate.getByText(/Connection interrupted/).waitFor();
    await details.getByRole("button", { name: "Start Interview" }).click();
    await details.getByRole("button", { name: "End Interview" }).waitFor();
    const before = await Interview.findById(item.id).select("+guestHash").lean();
    await candidate.reload();
    await candidate.getByText(item.problemStatement, { exact: true }).waitFor();
    await t.test("Python uses the local editor worker for word suggestions", async () => {
      const editor = candidate.locator(".monaco-editor");
      await editor.locator(".view-lines").click({ position: { x: 8, y: 8 } });
      await candidate.keyboard.press("Control+a");
      await candidate.keyboard.type("interviewValue = 1");
      await candidate.keyboard.press("Enter");
      await candidate.keyboard.type("interviewV");
      await candidate.keyboard.press("Control+Space");
      await editor
        .locator(".suggest-widget .monaco-list-row")
        .filter({ hasText: "interviewValue" })
        .first()
        .waitFor();
      const names = await Promise.all(
        candidate.workers().map((worker) => worker.evaluate(() => self.name)),
      );
      assert.ok(names.includes("monaco-editor"), JSON.stringify(names));
    });
    assert.equal(new URL(candidate.url()).pathname, "/room/" + item.id);
    const after = await Interview.findById(item.id).select("+guestHash").lean();
    assert.ok(before.guestHash === after.guestHash);
    assert.deepEqual(before.guestExpiresAt, after.guestExpiresAt);
    assert.deepEqual(before.consumedAt, after.consumedAt);
    assert.equal(after.candidateName, "Casey");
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
