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
    await first.setViewportSize({ width: 1920, height: 980 });
    assert.ok((await first.getByRole("form", { name: "Filter by date" }).boundingBox()).width > 1500);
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
    const question = first.getByRole("region", { name: "Problem statement" });
    await question.getByRole("button", { name: "Edit problem statement" }).click();
    await question.getByRole("textbox").fill("  ");
    assert.ok(await question.getByRole("button", { name: "Save" }).isDisabled());
    await question.getByRole("button", { name: "Cancel" }).click();
    await question.getByText("Implement a search field").waitFor();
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
    const legacyReplay = await open(origin + "/interviews/" + ended.id + "/replay");
    await legacyReplay.getByText("Replay unavailable", { exact: true }).waitFor();
    await legacyReplay.close();
    await first.getByRole("link", { name: "View replay" }).waitFor();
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
  await t.test("Windows and Linux Monaco offsets agree across multiline edits, saves and refresh", async (t) => {
    const item = await create(owner._id);
    const secret = randomBytes(32).toString("base64url");
    await backend("./dist/modules/candidate-joining/services/admission.js").reserveCandidate(
      item.invitationLink.split("/").pop(), "Guest", undefined, secret,
    );
    await backend("./dist/modules/interview-management/services/interview.service.js")
      .transitionInterview(String(owner._id), item.id, "start");
    // Simulate a pre-fix live snapshot with both Windows and Unix newlines.
    const Y = backend("yjs");
    const old = new Y.Doc();
    old.getText("code").insert(0, "old\r\nWindows\ncontent");
    await Interview.collection.updateOne({ _id: new mongoose.Types.ObjectId(item.id) }, {
      $set: { codeSnapshot: Buffer.from(Y.encodeStateAsUpdate(old)), snapshotRevision: 1, snapshotSavedAt: new Date() },
      $unset: { replayData: 1 },
    });
    old.destroy();
    // Standalone Monaco selects its default line ending from the user agent.
    const visitor = await browser.newContext({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    });
    await routeTestServer(visitor);
    await visitor.addInitScript(([id, token]) => sessionStorage.setItem("interview.guest." + id, token),
      [item.id, secret]);
    const a = await open(origin + "/interviews/" + item.id);
    const b = await visitor.newPage();
    t.after(async () => {
      await visitor.close();
      await a.close();
    });
    await b.goto(origin + "/room/" + item.id);
    const ready = (page) => page.getByText("Editing live", { exact: true }).waitFor();
    await Promise.all([ready(a), ready(b)]);
    const live = await backend("./dist/modules/live-collaboration/sockets/document.socket.js")
      .openDocument(rooms, item.id);
    const focus = (page) => page.locator(".monaco-editor .view-lines").click({ position: { x: 8, y: 8 } });
    async function agree(code) {
      // Short, fully visible lines. Compare actual rendered positions as well as Y.Text length.
      for (const page of [a, b]) {
        await page.getByText(code.length + " characters", { exact: true }).waitFor();
        await page.waitForFunction((expected) =>
          Array.from(document.querySelectorAll(".monaco-editor .view-line"))
            .sort((x, y) => x.offsetTop - y.offsetTop)
            .map((line) => line.textContent).join("\n") === expected, code, { timeout: 5000 });
      }
      assert.equal(live.document.code(), code);
    }
    await agree("old\nWindows\ncontent");
    await focus(a);
    await a.keyboard.press("Control+a");
    await a.keyboard.insertText("first\nsecond\nthird");
    await agree("first\nsecond\nthird");
    await focus(b);
    await b.keyboard.press("Control+End");
    await b.keyboard.insertText("!\r\nfourth");
    await agree("first\nsecond\nthird!\nfourth");
    await a.getByLabel("Programming language").selectOption("C++");
    await b.getByText("C++", { exact: true }).waitFor();
    await focus(a);
    await a.keyboard.press("Control+Home");
    await b.keyboard.press("Control+End");
    const saving = live.writer.flush();
    await Promise.all([a.keyboard.type("ABC"), b.keyboard.type("XYZ")]);
    const code = "ABCfirst\nsecond\nthird!\nfourthXYZ";
    await agree(code);
    await saving;
    await b.keyboard.press("Backspace");
    await agree(code.slice(0, -1));
    await b.getByRole("button", { name: "Undo", exact: true }).click();
    await b.getByRole("button", { name: "Redo", exact: true }).click();
    await agree(code.slice(0, -1));
    await live.writer.flush();
    const stored = await backend("./dist/modules/live-collaboration/services/snapshots.js").loadDocument(item.id);
    assert.equal(stored.document.code(), code.slice(0, -1));
    assert.equal(stored.language, "C++");
    stored.document.destroy();
    await b.reload();
    await ready(b);
    await agree(code.slice(0, -1));
  });
  const saved = await session(first);
  assert.ok(saved);
  const host = await open(own.invitationLink);
  await host.getByText("Connected as interviewer.").waitFor();
  assert.equal(new URL(host.url()).pathname, "/interviews/" + own.id);
  assert.equal((await Interview.findById(own.id)).consumedAt, undefined);
  await host.close();
  await t.test("owner confirms waiting candidate replacement and shares the new link", async (t) => {
    const item = await create(owner._id);
    const details = await open(item.invitationLink);
    await details.getByText("Connected as interviewer.").waitFor();
    await details.getByText("Not admitted").waitFor();
    const visitor = await browser.newContext();
    t.after(() => visitor.close());
    await routeTestServer(visitor);
    const candidate = await visitor.newPage();
    const join = async (link, name) => {
      await candidate.goto(link);
      await candidate.getByLabel("Display name").fill(name);
      await candidate.getByRole("button", { name: "Join interview" }).click();
      await candidate.getByText("Waiting for interviewer").waitFor();
      await details.getByText(name, { exact: true }).waitFor();
      await details.getByText("Candidate admitted").waitFor();
    };
    await join(item.invitationLink, "Jordan");
    const replace = details.getByRole("button", { name: "Regenerate link" });
    details.once("dialog", (prompt) => prompt.dismiss());
    await replace.click();
    assert.ok(await details.getByRole("button", { name: "Start Interview" }).isEnabled());
    let warning;
    details.once("dialog", (prompt) => {
      warning = prompt.message();
      return prompt.accept();
    });
    await replace.click();
    assert.match(warning, /disconnected and lose access/);
    const dialog = details.getByRole("dialog");
    await dialog.getByText("New invitation created").waitFor();
    await candidate.getByText("Disconnected", { exact: true }).waitFor();
    const fresh = await dialog.getByLabel("Candidate invitation link").inputValue();
    assert.ok(fresh !== item.invitationLink);
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();
    await dialog.getByText(/Link copied|Link selected/).waitFor();
    assert.ok(await dialog.getByLabel("Candidate email").isVisible());
    await dialog.getByRole("button", { name: "Done" }).click();
    await details.getByText("Not admitted").waitFor();
    await details.getByText("Invitation pending").waitFor();
    assert.ok(await details.getByRole("button", { name: "Start Interview" }).isDisabled());
    assert.ok(await details.getByRole("button", { name: "Email invitation" }).isEnabled());
    assert.ok(await replace.isEnabled());
    await join(fresh, "Taylor");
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
      const notePath = "/api/interviews/" + item.id + "/notes";
      const candidateRequests = [];
      const ownerWrites = [];
      visitor.on("request", (request) => {
        if (new URL(request.url()).pathname.includes("/notes")) candidateRequests.push(request.method());
      });
      details.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith(notePath) && ["POST", "PUT", "DELETE"].includes(request.method()))
          ownerWrites.push(request.method());
      });
      const notes = (page) => page.getByRole("region", { name: "Private notes" });
      const field = (page) => notes(page).getByRole("textbox").first();
      const button = (page, name) => notes(page).getByRole("button", { name, exact: true });
      const entries = page => notes(page).getByRole("listitem");
      let entryPath;
      const savedNotes = (page) => notes(page).getByText("Saved", { exact: true }).waitFor();
      const sentinel = randomBytes(10).toString("hex");
      const marker = "Owner only\n<em>" + sentinel + "</em>";
      for (const page of [candidate, details]) {
        page.on("pageerror", (error) => errors.push(error.message.slice(0, 160)));
        page.on("console", (entry) => {
          if (entry.text().includes(sentinel)) {
            errors.push("Private text appeared in a browser log");
            return;
          }
          if (page === details && /412|503/.test(entry.text()) && entry.location().url.includes(notePath))
            return;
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
      await details.getByText(item.problemStatement, { exact: true }).waitFor();
      const edit = details.getByRole("button", { name: "Edit problem statement" });
      await edit.click();
      assert.ok(await start.isDisabled());
      item.problemStatement = "Implement a queue with two stacks";
      await details.getByRole("textbox", { name: "Problem statement" }).fill(item.problemStatement);
      await details.getByRole("button", { name: "Save", exact: true }).click();
      await details.getByText("Problem statement saved.").waitFor();
      assert.equal((await Interview.findById(item.id)).problemStatement, item.problemStatement);
      assert.equal(await candidate.getByText(item.problemStatement).count(), 0);
      assert.equal(await notes(details).count(), 0);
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
      await t.test("locked problem, editor and owner-only notes use responsive columns", async () => {
        const original = details.viewportSize();
        const guestSize = candidate.viewportSize();
        try {
          for (const width of [1920, 1280, 1024, 768, 375]) {
            for (const page of [details, candidate]) {
              await page.setViewportSize({ width, height: 900 });
              const problem = await page.getByRole("region", { name: "Problem statement" }).boundingBox();
              const editor = await page.getByRole("region", { name: "Shared code editor" }).boundingBox();
              assert.equal(await page.getByRole("button", { name: "Edit problem statement" }).count(), 0);
              if (width >= 1024) {
                assert.ok(editor.x >= problem.x + problem.width && editor.width > problem.width);
                assert.equal(editor.y, problem.y);
              } else assert.ok(editor.y >= problem.y + problem.height);
              if (page === candidate) assert.equal(await notes(page).count(), 0);
              else {
                const panel = await notes(page).boundingBox();
                if (width >= 1280) {
                  assert.ok(panel.x >= editor.x + editor.width && editor.width > panel.width);
                  assert.equal(panel.y, editor.y);
                } else assert.ok(panel.y >= editor.y + editor.height);
              }
              assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            }
          }
        } finally {
          await details.setViewportSize(original);
          await candidate.setViewportSize(guestSize);
        }
      });
      await t.test("live creation respects Retry-After and reuses its UUID", async () => {
        const attempts = [];
        await details.route("**/notes", async route => {
          if (route.request().method() !== "POST") return route.fallback();
          const body = route.request().postDataJSON();
          assert.deepEqual(Object.keys(body).sort(), ["content", "requestId"]);
          attempts.push(body.requestId);
          if (attempts.length > 1) return route.fallback();
          await route.fulfill({
            status: 503,
            headers: { "Access-Control-Allow-Origin": origin, "Access-Control-Expose-Headers": "Retry-After", "Retry-After": "1" },
            json: { success: false, message: "Clock unavailable" },
          });
        });
        await field(details).fill("clock retry");
        await button(details, "Add note").click();
        await notes(details).getByText(/Retry in 1 second/).waitFor();
        assert.ok(await button(details, "Add note").isDisabled());
        assert.equal(await field(details).inputValue(), "clock retry");
        await button(details, "Add note").click();
        await entries(details).getByText("clock retry").waitFor();
        assert.equal(attempts.length, 2);
        assert.equal(attempts[0], attempts[1]);
        await details.unroute("**/notes");
        await button(details, "Delete").click();
        await details.getByRole("button", { name: "Delete permanently" }).click();
        await notes(details).getByText("No notes yet").waitFor();
        ownerWrites.length = 0;
      });
      await t.test("owner notes debounce edits, serialize slow saves and stay private", async () => {
        await notes(details).getByText("No notes yet").waitFor();
        assert.equal(await notes(candidate).count(), 0);
        assert.equal(await field(details).getAttribute("maxlength"), "10000");
        await field(details).fill("a".repeat(10001));
        await notes(details).getByText("10,000 / 10,000 characters").waitFor();
        await field(details).fill("initial");
        const created = details.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(notePath));
        await button(details, "Add note").click();
        const result = await (await created).json();
        entryPath = notePath + "/" + result.data.entries[0].id;
        await entries(details).getByText(/^\d+:\d{2} remaining$/).waitFor();
        await button(details, "Edit").click();
        const gate = Promise.withResolvers();
        await details.route("**/notes/*", async (route) => {
          if (route.request().method() === "PUT") await gate.promise;
          await route.fallback();
        });
        try {
          await field(details).fill("first draft");
          await notes(details).getByText("Unsaved changes").waitFor();
          await details.waitForTimeout(350);
          assert.deepEqual(ownerWrites, ["POST"]);
          await notes(details).getByText("Saving…").waitFor();
          await field(details).fill("intermediate");
          await field(details).fill(marker);
          await details.waitForTimeout(950);
          assert.deepEqual(ownerWrites, ["POST", "PUT"]);
        } finally {
          gate.resolve();
        }
        await savedNotes(details);
        await details.unroute("**/notes/*");
        assert.equal(await field(details).inputValue(), marker);
        assert.deepEqual(ownerWrites, ["POST", "PUT", "PUT"]);
        assert.equal(await notes(details).locator("em").count(), 0);
        assert.ok(!(await candidate.locator("body").innerText()).includes(sentinel));
        for (const page of [details, candidate]) {
          assert.equal(await page.evaluate(value => [localStorage, sessionStorage].some(storage =>
            JSON.stringify(storage).includes(value)), sentinel), false);
        }
      });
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
      await button(details, "Edit").click();
      await savedNotes(details);
      assert.equal(await field(details).inputValue(), marker);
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
      await t.test("pending autosave follows the owner across interview termination", async () => {
        const gate = Promise.withResolvers();
        await details.route("**/notes/*", async (route) => {
          if (route.request().method() === "PUT") await gate.promise;
          await route.fallback();
        });
        try {
          await field(details).fill("Draft across termination");
          await field(details).blur();
          await notes(details).getByText("Saving…").waitFor();
          details.once("dialog", (dialog) => dialog.accept());
          await details.getByRole("button", { name: "End Interview" }).click();
          await candidate.getByRole("heading", { name: "Interview ended" }).waitFor();
          await details.getByRole("link", { name: "View replay" }).waitFor();
          assert.equal(await field(details).inputValue(), "Draft across termination");
        } finally {
          gate.resolve();
        }
        await savedNotes(details);
        await details.unroute("**/notes/*");
      });
      await details.getByText(item.problemStatement, { exact: true }).waitFor();
      assert.equal(await edit.count(), 0);
      const endedProblem = await details.getByRole("region", { name: "Problem statement" }).boundingBox();
      const endedNotes = await notes(details).boundingBox();
      assert.ok(endedNotes.x >= endedProblem.x + endedProblem.width);
      assert.equal(await problem.count(), 0);
      assert.equal(await candidate.locator(".monaco-editor").count(), 0);
      await details.getByRole("link", { name: "View replay" }).waitFor();
      assert.equal(await details.locator(".monaco-editor").count(), 0);
      assert.equal(await select.count(), 0);
      await t.test("network recovery and cross-tab comparison preserve the local draft", async () => {
        assert.deepEqual(ownerWrites, ["POST", "PUT", "PUT", "PUT"]);
        assert.deepEqual(candidateRequests, []);
        failPath = notePath;
        const tab = await open(details.url());
        try {
          await notes(tab).getByText(/Could not load/).waitFor();
          assert.equal(await field(tab).count(), 0);
          failPath = "";
          await notes(tab).getByRole("button", { name: "Retry" }).click();
          await button(tab, "Edit").click();
          await savedNotes(tab);
          assert.equal(await field(tab).inputValue(), "Draft across termination");
          failPath = entryPath;
          await field(tab).fill("offline edit");
          await notes(tab).getByText("Save failed", { exact: true }).waitFor();
          await field(tab).fill("latest offline edit");
          failPath = "";
          await tab.evaluate(() => window.dispatchEvent(new Event("online")));
          await savedNotes(tab);
          assert.equal(await field(tab).inputValue(), "latest offline edit");

          await field(details).fill("Other draft");
          await notes(details).getByText("Conflict", { exact: true }).waitFor();
          await notes(details).getByRole("button", { name: "Compare saved notes" }).click();
          await notes(details).getByText("latest offline edit", { exact: true }).first().waitFor();
          assert.equal(await field(details).inputValue(), "Other draft");
          await notes(details).getByRole("button", { name: "Keep my draft" }).click();
          await savedNotes(details);

          await field(tab).fill("stale tab");
          await notes(tab).getByText("Conflict", { exact: true }).waitFor();
          await notes(tab).getByRole("button", { name: "Compare saved notes" }).click();
          await notes(tab).getByText("Other draft", { exact: true }).first().waitFor();
          assert.equal(await field(tab).inputValue(), "stale tab");
          tab.once("dialog", (dialog) => dialog.accept());
          await notes(tab).getByRole("button", { name: "Load saved notes" }).click();
          await savedNotes(tab);
          assert.equal(await field(tab).inputValue(), "Other draft");
        } finally {
          failPath = "";
          await tab.close();
        }
      });
      await t.test("confirmed delete cancels pending autosave and stays deleted", async () => {
        const remove = notes(details).getByRole("button", { name: "Delete note", exact: true });
        await remove.click();
        await details.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
        const before = ownerWrites.length;
        await field(details).fill("must never come back");
        await remove.click();
        await details.getByRole("button", { name: "Delete permanently" }).click();
        await notes(details).getByText("No notes yet").waitFor();
        assert.equal(await field(details).inputValue(), "");
        await details.waitForTimeout(1100);
        assert.deepEqual(ownerWrites.slice(before), ["DELETE"]);
        await details.reload();
        await notes(details).getByText("No notes yet").waitFor();
      });
      await t.test("two editable entries and an unsent composer survive a cross-tab conflict", async () => {
        const composer = notes(details).getByRole("textbox", { name: "New note" });
        for (const text of ["alpha", "beta"]) {
          await composer.fill(text);
          await button(details, "Add note").click();
          await entries(details).getByText(text, { exact: true }).waitFor();
        }
        const tab = await open(details.url());
        const row = (page, index) => entries(page).nth(index);
        try {
          for (const index of [0, 1])
            await row(details, index).getByRole("button", { name: "Edit" }).click();
          await composer.fill("not yet submitted");
          await row(tab, 0).getByRole("button", { name: "Edit" }).click();
          await row(tab, 0).getByRole("textbox").fill("remote alpha");
          await row(tab, 0).getByText("Saved", { exact: true }).waitFor();
          const first = row(details, 0);
          const second = row(details, 1);
          await first.getByRole("textbox").fill("local alpha");
          await second.getByRole("textbox").fill("local beta");
          await first.getByText("Conflict", { exact: true }).waitFor();
          await second.getByText("Saved", { exact: true }).waitFor();
          await first.getByText("Compare saved notes").click();
          await first.getByText("remote alpha").waitFor();
          assert.equal(await first.getByRole("textbox").inputValue(), "local alpha");
          assert.equal(await second.getByRole("textbox").inputValue(), "local beta");
          assert.equal(await composer.inputValue(), "not yet submitted");
          await first.getByText("Keep my draft").click();
          await first.getByText("Saved", { exact: true }).waitFor();
          await tab.reload();
          await entries(tab).getByText("local alpha").waitFor();
          await entries(tab).getByText("local beta").waitFor();
          await button(details, "Discard").click();
          for (const count of [1, 0]) {
            await button(details, "Delete note").first().click();
            await details.getByRole("button", { name: "Delete permanently" }).click();
            await details.waitForFunction(n => document.querySelectorAll('ol[aria-label="Notes timeline"] li').length === n, count);
          }
        } finally {
          await tab.close();
        }
      });
      await t.test("loading, legacy, live and ended badges keep server order", async () => {
        const tab = await context.newPage();
        const gate = Promise.withResolvers();
        try {
          await tab.route("**/notes", async route => {
            await gate.promise;
            const entries = [["legacy", null], ["live", 3700000], ["live", 120000], ["ended", null]]
              .map(([phase, remainingMs], i) => ({
                phase, remainingMs, id: String(i), content: "Entry " + i,
                createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
              }));
            await route.fulfill({ headers: { "Access-Control-Allow-Origin": origin },
              json: { success: true, data: { entries, version: '"fixture:1"' } } });
          });
          await tab.goto(details.url());
          await notes(tab).getByText("Loading notes…").waitFor();
          gate.resolve();
          await entries(tab).last().waitFor();
          assert.deepEqual(await entries(tab).locator("span:not(:empty)").allTextContents(),
            ["Timestamp unavailable", "01:01:40 remaining", "02:00 remaining", "After interview"]);
        } finally {
          gate.resolve();
          await tab.close();
        }
      });
      await t.test("a lost insert response cannot undo another tab's deletion", async () => {
        const tab = await open(details.url());
        const release = Promise.withResolvers();
        const inserted = Promise.withResolvers();
        const timeout = setTimeout(() => inserted.resolve(0), 15000);
        try {
          await notes(tab).getByText("No notes yet").waitFor();
          await tab.route("**/notes", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            const response = await route.fetch({ url: apiOrigin + notePath });
            inserted.resolve(response.status());
            await release.promise;
            await route.abort("failed");
          }, { times: 1 });
          await field(tab).fill(marker);
          await button(tab, "Add note").click();
          assert.equal(await inserted.promise, 201);
          await details.reload();
          await entries(details).getByText("After interview").waitFor();
          await button(details, "Delete").click();
          await details.getByRole("button", { name: "Delete permanently" }).click();
          await notes(details).getByText("No notes yet").waitFor();
          release.resolve();
          await button(tab, "Retry").click();
          await button(tab, "Refresh timeline").waitFor();
          failPath = notePath;
          await button(tab, "Refresh timeline").click();
          await notes(tab).getByText(/Could not load/).waitFor();
          failPath = "";
          await button(tab, "Retry").click();
          await notes(tab).getByText("No notes yet").waitFor();
          await button(tab, "Add note").click();
          await button(tab, "Refresh timeline").waitFor();
          assert.equal(await field(tab).inputValue(), marker);
          assert.equal(await tab.evaluate((value) =>
            [localStorage, sessionStorage].some((storage) =>
              Object.values(storage).some((entry) => entry.includes(value))), sentinel), false);
          await details.reload();
          await notes(details).getByText("No notes yet").waitFor();
        } finally {
          failPath = "";
          clearTimeout(timeout);
          release.resolve();
          await tab.close();
        }
      });
      const final = await Interview.findById(item.id).select("+codeSnapshot +snapshotRevision").orFail();
      assert.equal(final.status, "ended");
      assert.equal(final.programmingLanguage, "Python");
      assert.ok(final.snapshotRevision > persisted.snapshotRevision);
      const Y = backend("yjs");
      const restored = new Y.Doc();
      Y.applyUpdate(restored, final.codeSnapshot);
      assert.equal(restored.getText("code").toString(), "print(42)");
      await t.test("owner replay matches final saved text after restart, with independent note CRUD", async () => {
        const tab = await context.newPage();
        try {
          const pending = tab.waitForResponse(r => r.url().endsWith("/replay") && r.url().includes("/api/") && r.request().method() === "GET");
          await tab.goto(origin + "/interviews/" + item.id + "/replay");
          const response = await pending;
          assert.equal(response.status(), 200);
          const { data } = await response.json();
          assert.equal(data.status, "complete");
          assert.deepEqual(new Set(data.events.filter(e => e.type === "edit").map(e => e.actor)), new Set(["candidate", "interviewer"]));
          assert.ok(data.events.some(e => e.type === "language" && e.language === "Rust"));
          const { timeline } = await import("../src/features/session-replay/utils/playback.ts");
          const last = timeline(data)(data.durationMs);
          assert.equal(last.code, restored.getText("code").toString());
          assert.equal(last.language, final.programmingLanguage);
          await tab.getByText(item.problemStatement, { exact: true }).waitFor();
          assert.equal(await tab.getByRole("button", { name: "Edit problem statement" }).count(), 0);
          const replayProblem = await tab.getByRole("region", { name: "Problem statement" }).boundingBox();
          const replayNotes = await notes(tab).boundingBox();
          assert.ok(replayProblem.y >= replayNotes.y + replayNotes.height);
          const slider = tab.getByRole("slider");
          await tab.locator(".monaco-editor .view-lines").waitFor();
          for (const rate of [2, 4, 1]) {
            const control = tab.getByRole("button", { name: rate + "x", exact: true });
            await control.click();
            assert.equal(await control.getAttribute("aria-pressed"), "true");
          }
          await tab.getByRole("button", { name: "Play", exact: true }).click();
          await tab.waitForFunction(() => document.querySelector('input[type="range"]').valueAsNumber > 0);
          await tab.getByRole("button", { name: "Pause" }).click();
          const paused = await slider.inputValue();
          await tab.waitForTimeout(150);
          assert.equal(await slider.inputValue(), paused);
          await tab.getByRole("button", { name: "Restart" }).click();
          assert.equal(await slider.inputValue(), "0");
          await tab.getByRole("button", { name: "Forward 10 seconds" }).click();
          assert.equal(await slider.inputValue(), "10000");
          await tab.getByRole("button", { name: "Back 10 seconds" }).click();
          assert.equal(await slider.inputValue(), "0");
          await slider.press("End");
          await tab.waitForFunction(() => document.querySelector(".view-lines")?.textContent.includes("print(42)"));
          await tab.getByLabel("New note").fill(marker);
          await button(tab, "Add note").click();
          await entries(tab).getByText("After interview").waitFor();
          await button(tab, "Edit").click();
          await tab.getByLabel("Edit note").fill("Review " + sentinel);
          await savedNotes(tab);
          await tab.reload();
          await entries(tab).getByText("Review " + sentinel).waitFor();
          await button(tab, "Delete").click();
          await tab.getByRole("button", { name: "Delete permanently" }).click();
          await notes(tab).getByText("No notes yet").waitFor();
          await tab.setViewportSize({ width: 375, height: 800 });
          await tab.locator(".monaco-editor").waitFor();
          assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        } finally { await tab.close(); }
      });
      restored.destroy();
      assert.ok((await session(details)) === saved);
    },
  );
  await t.test("replay note timestamps seek and pause without using the shortened recording duration", async () => {
    const item = await create(owner._id);
    await Interview.updateOne({ _id: item.id }, { status: "ended", endedAt: new Date() });
    const tab = await context.newPage();
    const respond = (route, data) => route.fulfill({
      headers: { "Access-Control-Allow-Origin": origin }, json: { success: true, data },
    });
    try {
      await tab.route("**/api/interviews/*/replay", route => respond(route, {
        title: "Note seeking", initialCode: "initial", initialLanguage: "Go", durationMs: 60000,
        status: "complete", events: [10000, 20000].map((elapsedMs, i) => ({
          type: "edit", actor: "candidate", elapsedMs, sequence: i + 1,
          operations: [{ insert: i ? "later" : "first" }],
        })),
      }));
      await tab.route("**/notes", route => respond(route, {
        version: '"fixture:1"',
        entries: [["live", 1790000], ["live", 1780000], ["ended", null], ["legacy", null]]
          .map(([phase, remainingMs], id) => ({
            phase, remainingMs, id: String(id), content: "Observation " + id,
            createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
          })),
      }));
      await tab.goto(origin + "/interviews/" + item.id + "/replay");
      const panel = tab.getByRole("region", { name: "Private notes" });
      const row = panel.getByRole("listitem").first();
      const slider = tab.getByRole("slider");
      await tab.locator(".monaco-editor .view-lines").waitFor();
      await row.getByText("Observation 0").waitFor();
      for (const width of [1280, 375]) {
        await tab.setViewportSize({ width, height: 800 });
        const edit = await row.getByTitle("Edit note").boundingBox();
        const remove = await row.getByTitle("Delete note").boundingBox();
        const content = await row.getByText("Observation 0").boundingBox();
        assert.ok(edit.x >= content.x + content.width && edit.x === remove.x);
        assert.ok(remove.y >= edit.y + edit.height);
        assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await panel.getByRole("button", { name: "29:40 remaining" }).click();
      assert.equal(await slider.inputValue(), "20000");
      await tab.waitForFunction(() => document.querySelector(".view-lines")?.textContent.includes("laterfirstinitial"));
      await tab.getByRole("button", { name: "Play", exact: true }).click();
      await tab.waitForFunction(() => document.querySelector('input[type="range"]').valueAsNumber > 20000);
      await panel.getByRole("button", { name: "29:50 remaining" }).click();
      await tab.getByRole("button", { name: "Play", exact: true }).waitFor();
      await tab.waitForFunction(() => document.querySelector(".view-lines")?.textContent === "firstinitial");
      assert.equal(await slider.getAttribute("aria-valuetext"), "00:10");
      await panel.getByRole("button", { name: "After interview" }).click();
      await panel.getByText("This note was added after the interview ended.").waitFor();
      await panel.getByText("Timestamp unavailable").waitFor();
      assert.equal(await panel.getByRole("button", { name: "Timestamp unavailable" }).count(), 0);
      assert.equal(await slider.inputValue(), "10000");
    } finally {
      await tab.close();
    }
  });
  await t.test("replay loading, partial, empty, expired and failed recording responses", async () => {
    const item = await create(owner._id);
    await Interview.updateOne({ _id: item.id }, { status: "ended", endedAt: new Date() });
    const tab = await context.newPage();
    const gate = Promise.withResolvers();
    let status = 200;
    const data = {
      title: "Replay states", version: 1, initialCode: "", initialLanguage: "Go",
      status: "partial", durationMs: 30000, events: [],
    };
    try {
      await tab.route("**/api/interviews/*/replay", async route => {
        await gate.promise;
        await route.fulfill({ status, headers: { "Access-Control-Allow-Origin": origin },
          json: status === 200 ? { success: true, data } : { success: false, message: "Replay request failed" } });
      });
      await tab.goto(origin + "/interviews/" + item.id + "/replay");
      await tab.getByText("Loading replay…").waitFor();
      gate.resolve();
      await tab.getByText(/Partial recording/).waitFor();
      await tab.getByText("No changes recorded").waitFor();
      assert.ok(await tab.getByRole("slider").isDisabled());
      status = 503;
      await tab.reload();
      await tab.getByText(/Replay request failed/).waitFor();
      status = 410;
      await tab.getByRole("button", { name: "Retry" }).click();
      await tab.getByText(/recording has expired/).waitFor();
    } finally {
      gate.resolve();
      await tab.close();
    }
  });
  await t.test("a denied edit hides the cached timeline after interview removal", async t => {
    const item = await create(owner._id);
    await Interview.updateOne({ _id: item.id }, { status: "ended", endedAt: new Date() });
    const tab = await open(origin + "/interviews/" + item.id);
    t.after(() => tab.close());
    const panel = tab.getByRole("region", { name: "Private notes" });
    const marker = randomBytes(12).toString("hex");
    await panel.getByLabel("New note").fill(marker);
    await panel.getByRole("button", { name: "Add note" }).click();
    await panel.getByRole("button", { name: "Edit" }).click();
    await Interview.updateOne({ _id: item.id }, { $currentDate: { deletedAt: true } });
    const denied = tab.waitForResponse(response => response.request().method() === "PUT" &&
      response.url().includes("/notes/"));
    await panel.getByLabel("Edit note").fill("pending edit");
    assert.equal((await denied).status(), 404);
    await panel.waitFor({ state: "detached", timeout: 3000 });
    assert.ok(!(await tab.locator("body").innerText()).includes(marker));
  });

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
