# Live collaboration architecture

## Milestone 1 — Interview lifecycle

The existing Express router and JWT middleware own lifecycle commands. The service uses one conditional MongoDB update scoped to the owner, interview and expected status. Start checks a consumed invitation, guest digest and unexpired session against database time. End clears the guest digest. MongoDB supplies transition timestamps. No new collection or index is needed.

The single Socket.IO server in `server.ts` authorizes owner and guest connections in scheduled and live interviews. Participants cannot request transitions via socket messages. The server sends live data only after the database transition, to sockets in the matching room with valid authorization. A fresh post-join read restores the current phase. Ending emits a terminal event and disconnects local members. A participant offline at end gets an unavailable-room response on reconnect.

New admission stays scheduled-only. Recovery during either phase checks the original invitation and guest digests, both expiry dates and existing admission. It never extends guest access. The owner can start while the admitted candidate is disconnected, including during recovery.

## Verification

Run `TEST_MONGO_PORT=27941 npm test` in backend with disposable MongoDB on that port. The admission suite covers transition races, authorization, recovery and revocation. After both builds, run `frontend/test/session.browser.mjs` with the same test port, playwright-core and CHROMIUM_PATH. Separate browser contexts verify waiting room privacy, live transition, refresh, ending and a lost admission response across start.

## Milestone 2 — Local editor and workers

The frontend lockfile resolves monaco-editor 0.58.0, yjs 13.6.33, y-monaco 0.1.6 and y-protocols 1.0.7. Turbopack must resolve y-monaco’s static import of y-protocols/awareness even though this milestone uses no awareness provider. The backend uses yjs 13.6.33 for the room engine and NodeNext compatibility tests. The starter-code utility supplies templates for all 13 interview languages. It is not connected to interview creation or admission.

The lightweight LocalEditor wrapper is mounted only for LIVE interviews. Next dynamic import with SSR disabled keeps Monaco and Yjs behind a client-side split point. The creation dialog shares just the language map. In frontend/next.config.ts the Turbopack alias maps the legacy monaco-editor/esm/vs/editor/editor.api.js import in y-monaco to the package export monaco-editor/editor/editor.api.js. Keep the binding and editor on a single API instance.

The browser-only collaborative-editor.tsx module configures MonacoEnvironment.getWorker before creating a model. Literal new Worker(new URL(..., import.meta.url)) calls let Turbopack emit same-origin module workers. JavaScript and TypeScript use language/typescript/ts.worker.js. Other supported languages use editor/editor.worker.js. No CDN, copied worker assets or extra server is required.

Each mount owns one Y.Doc, its code Y.Text, one Monaco model, editor and MonacoBinding. A Y.UndoManager tracks local binding transactions. Cleanup cancels scheduled initialization, detaches observers, disposes actions, undo history, binding, editor and model, then destroys the document. Monaco controls shared language worker lifetimes. Reopening requests the current document from the server.

## Compatibility checks

Run backend typecheck, build and the database-backed test suite. The local Yjs test is in backend/test/live-collaboration/compatibility.test.ts. In frontend run npm run lint, npx tsc --noEmit and npm run build. Run the browser suite above against the production build. It checks worker diagnostics, word suggestions, isolation, Y.Text length, toolbar and keyboard undo/redo, three remounts, worker reuse, shared text after refresh and editor removal on end. This checks observable resource behavior without a heap profiling guarantee.

## Milestone 3 — In-memory collaboration

The existing room server attaches document handlers after handshake authentication. Start or the first authorized live join opens one document keyed by server and interview ID. Opening is synchronous and idempotent. Only construction seeds the code text from the interview language. Deleting everything or disconnecting all sockets leaves that document intact. Ending queues the existing terminal event for both roles, destroys and removes the document, then disconnects room members.

Each request checks the server-assigned role, interview, room membership, LIVE flag and credential deadline. Outbound updates check recipients too. A role shares its rate limits across tabs. This assumes one backend process owns lifecycle notifications and all connections. After five minutes without sockets, the server releases a saved document and its room limits. An active finalization or a pending write prevents eviction. A successful retry schedules cleanup again if the room is still empty.

The server accepts Yjs V1 plain text deltas for the code field. It checks framing, content and complexity, then tests integration in a disposable Y.Doc because Yjs transactions lack rollback. This costs work proportional to the document size. Missing dependencies and out-of-bounds documents fail before the authoritative document changes. The live document emits a delta only for an actual change. Milestone 5 adds the persistence path below. Recheck the decoder against the compatibility tests when upgrading Yjs.

The client mounts a fresh document on a new authorized connection and subscribes before requesting sync. Socket.IO ordering places earlier edits in the sync response and later edits after it. Remote transactions carry a distinct origin so they never echo or enter local undo history. Clients do not queue offline edits.

The admission integration suite uses real sockets and disposable MongoDB to check isolation, concurrent edits, malformed messages, duplicate suppression, empty documents, rate limits and lifecycle cleanup. The production browser suite compares both Monaco views and forces a transport disconnect during editing.

## Milestone 4 — Workspace

The same Room component renders Workspace on both routes after receiving a verified LIVE event. The owner passes the existing end action into this view. The waiting room and final screen have no editor. The room hook listens for workspace events before Monaco loads. A language switch calls Monaco’s setModelLanguage on the current model without touching the Yjs document, binding, provider or undo manager.

The server holds the current language in the same in-memory session as the document. On start, live join, disconnect and language change, it recomputes both presence flags from connected, unexpired sockets in the authorized room. A second tab shares the same role. Disconnecting one tab leaves the role online while any valid tab remains. Closing the session stops all workspace events.

Backend socket tests check candidate denial, invalid payloads, role aggregation and the language on reconnect. The production Chrome tests cover separate contexts, a second owner tab, language services and undo after a switch, disconnect and refresh, both end screens and 375-pixel layouts.

## Milestone 5 — Latest snapshot

Interview stores one BSON binary Yjs V1 update in `codeSnapshot`, a monotonic `snapshotRevision` and a MongoDB-generated `snapshotSavedAt`. All three fields use select false and remain outside the interview API. The existing `programmingLanguage` changes atomically with those fields. No backfill or extra index is required. The first live open seeds starter code only when all three internal fields are absent.

The registry shares an initialization promise across concurrent requests. The load path checks native BSON types, size (512 KiB maximum), Yjs framing, plain code content, contiguous client clocks, delete ranges, missing dependencies and existing document limits. Tombstones preserve deleted text positions. Invalid or incomplete data blocks opening until repaired. The server never replaces it with a template. There is no previous-version archive.

Each session tracks accepted and persisted revisions. The first initialization and actual changes mark the session dirty. A writer coalesces changes for 750 ms and targets a write within five seconds of the first dirty change. A slow in-flight write or outage can delay completion. Each write captures the language and binary state together before yielding. MongoDB requires live status and a lower revision or absent legacy fields. Majority acknowledgement advances the saved revision. A retry can confirm an identical committed frame after a lost acknowledgement. Failures keep pending work and retry with exponential delays from one to thirty seconds.

Ending freezes updates, waits for writes and flushes the latest revision before the guarded status change. An ambiguous end response triggers an owner-scoped status check. If the database cannot confirm the phase, the already saved room is disconnected for fresh authorization. SIGINT and SIGTERM stop connections and attempt a final drain up to three times. An unsuccessful drain logs a failure and sets a nonzero exit code. Forced termination can lose pending changes. Run a single backend instance.

Run the backend suite with disposable MongoDB for storage and lifecycle cases. The snapshot tests also use a controlled clock for debounce and retries. The production browser test replaces the API listener and Socket.IO registry on the same port while retaining MongoDB, then verifies code, language, presence and refresh in two contexts.

## Milestone 6 — Local regression coverage

The browser suite registers an interviewer, captures the Brevo request locally, verifies the OTP, signs in, creates an interview through the dashboard and shares its link with a separate candidate context. It exercises concurrent editing, language changes, refresh, a fresh API listener and registry, final-save failure and retry. It decodes the final MongoDB snapshot after termination. The database recovery suite disconnects and reconnects Mongoose against a disposable database and advances the idle timer with a test clock.

Run the backend suite with TEST_MONGO_PORT pointing to disposable local MongoDB, then build both applications. Run the browser script with the same test port, playwright-core available to Node and CHROMIUM_PATH pointing to Chrome. These checks do not send real emails or verify deployed infrastructure. A deployed smoke test must separately confirm HTTPS, WebSocket upgrades, allowed origins, email delivery and shutdown behavior.
