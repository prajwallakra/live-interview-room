# Two-day implementation and deployment plan

## Status and deadline call

The repository currently has a backend auth foundation and starter-only frontend. No interview journey exists. Completing all seven polished features, integration tests, and deployment in two days is high risk. Optimize for one complete demonstrated journey: verified interviewer creates an interview, sends/gets an invite link, candidate joins without an account, both enter a room and see synchronized code, and interviewer can finish the session. Timer, notes, replay, and broad polish are thin MVP slices after this journey works.

The current auth work is local and uncommitted. First preserve it with a reviewed commit before feature work; do not reset or rewrite history.

## Recommended order and feature matrix

| Order / timebox | Feature and dependencies | Backend tasks / API or events | Frontend tasks | Data and tests | Deployment and acceptance |
|---|---|---|---|---|---|
| 0 / 1–2 h | Auth vertical slice; currently implemented in backend. Blocks all interviewer UI. | Keep current register/login/OTP/me routes. Replace SMTP adapter with an HTTPS transactional email API for Render Free. Add route integration tests for register, verify, login, and `/me`. | Build register, verify-email, login, and signed-in shell pages; store access token safely for the MVP and attach it to API calls. Avoid putting tokens in URLs. | Existing User/Otp only. Test API status and safe responses; one browser smoke journey. | Commit auth baseline, deploy backend and frontend, set env, verify register → verify → login → `/me`. This is the starting platform, not feature-complete product functionality. |
| 1 / 2–3 h | Interview management; requires auth. | Add Interview model, owner-scoped CRUD/status services and REST: `POST/GET /api/interviews`, `GET/PATCH /api/interviews/:id`, `POST /api/interviews/:id/invite`. | Dashboard list, create form, interview detail, copy invite link. | Interview collection; test owner isolation, validation, duplicate/unknown IDs, status changes. | Deploy after local owner/create/list/invite integration tests; verify a newly created interview persists on the deployed Atlas DB. |
| 2 / 1–2 h | Candidate joining; requires interview invite. | `POST /api/invites/:token/join`; validate hashed invite and expiry, set/validate display name, issue scoped short-lived guest credential; optionally expose waiting status. | Invite landing page, name form, invalid/expired states, waiting room. | Invite hash and expiry on Interview; test valid, expired, revoked, repeated join, and no candidate account creation. | Deploy with management slice; open copied link in private browser, join without login, confirm correct waiting room. |
| 3 / 3–4 h | Live collaboration; requires join/auth model and deployed Socket.IO backend. | Attach Socket.IO to current HTTP server. Events: `room:join`, `room:joined`, `presence:update`, `doc:sync`, `doc:update`, `room:error`. Validate role/credential and room membership. Add size/rate limits. | Room page, participant/presence panel, editor integration. Use Monaco and Yjs/y-monaco only if dependencies install/build cleanly; otherwise ship synchronized plain-text editor as explicit MVP fallback. | Minimal session snapshot/state on Interview or separate session record. Test two clients, unauthorized room join, disconnect/rejoin, and server persistence/recovery. | Deploy backend first, then frontend; test two separate browsers against deployed URL. Acceptance: edits appear both ways and outsiders cannot join. |
| 4 / 45–60 min | Interview timer; depends on active room. | Server-owned `timer:start`, `timer:pause`, `timer:resume`, `timer:sync`, `timer:stop`; persist deadline and pause remainder. | Timer controls for interviewer and read-only timer for candidate. | Timer fields on Interview; test transitions, reconnect sync, owner-only controls. | Deploy with collaboration, verify refresh/reconnect does not reset timer. If time is short, ship start/stop only with clear UI. |
| 5 / 45–60 min | Private notes; depends on owner-scoped interview. | `GET/PATCH /api/interviews/:id/notes`, always owner-only. Never broadcast notes. | Interviewer-only notes panel, save indicator. | `privateNotes` on Interview; test candidate denial and persistence after reload. | Deploy and verify note persistence plus denial with candidate credential. |
| 6 / 1–2 h | Session replay; depends on collaboration. | Persist sanitized ordered `editor:operation` records and periodic snapshots. `GET /api/interviews/:id/replay`; expose controlled replay data only to interviewer. | Interviewer replay view with play/pause/scrub; candidate does not see notes. | Bounded `InterviewEvent` collection/index by interview+sequence; tests ordering, replay reconstruction, limits, ownership. | Deploy and test replay after session end. Set TTL/retention or event cap to fit Atlas Free storage. |
| Final / 2–3 h reserved | End-to-end hardening and deployment. | Fix integration failures, health check, production CORS and config validation, no secrets in logs. | Responsive/error/loading states; smoke route. | Run all suites and explicit two-browser deployed checks. | Commit/push each complete slice; verify Vercel URL → Render API → Atlas/email. Do not start another slice with a broken deployed one. |

Timeboxes are estimates, not promises. If the collaboration slice slips, cut replay depth and visual polish before cutting invitation security, ownership checks, or the deployed end-to-end journey.

## Incremental workflow for every slice

1. Read the feature docs and write/adjust the feature acceptance criteria before coding.
2. Implement the smallest backend/frontend pair behind that slice; do not build frontend mocks that drift from real APIs.
3. Add service tests and route-level integration tests for success, validation, authorization, and failure paths.
4. Run backend `npm test`, `npm run typecheck`, `npm run build`; frontend `npm run lint`, `npx tsc --noEmit`, `npm run build`.
5. Test locally with real MongoDB and two browser sessions where relevant. Avoid claiming mocked tests prove database or socket deployment behavior.
6. Review diff and environment variables. Commit the feature as a focused milestone, then push it. Do not amend/reset existing project history.
7. Deploy backend and frontend together when their contract is ready. Verify health, auth, feature flow, logs, CORS, email delivery and socket reconnection in the deployed environment.
8. Record deployed URLs, variables (names only), result, and known limits in the feature docs before moving on.

## Deployment sequence

### Initial platform

- Create a Render Node web service rooted at `backend`; build with `npm ci && npm run build`, start with `npm start`. Confirm the start command serves the compiled entry and health check path is `/api/health`.
- Create a Vercel project rooted at `frontend` and deploy the Next.js app.
- Configure Render `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_URL`, and email API secrets. Configure Vercel `NEXT_PUBLIC_API_URL` to the Render HTTPS URL. Never commit real values.
- Keep MongoDB Atlas Network Access restricted to the deployment's reachable IP strategy. Do not permanently open `0.0.0.0/0` for convenience without accepting and documenting the security tradeoff.
- Test cold start, CORS, register/verify/login, and `/api/auth/me` before feature deployment.

### Every feature deploy

- Deploy backend changes first if they are backward-compatible; deploy matching frontend immediately after. For breaking API changes, deploy a compatible transition or deploy both within one short maintenance window.
- Verify the exact acceptance flow on production URLs. Record the commit SHA and smoke-test result.
- Render Free sleeps after 15 minutes without HTTP or WebSocket activity and may take about a minute to wake. It is adequate for a demo, not a reliable real interview. Free WebSocket traffic does count as activity, but process restarts and idle wakeups remain possible.
- Render Free blocks SMTP ports 465 and 587 (port 25 is blocked across plans). Switch the existing Nodemailer service to a Brevo HTTPS API adapter before using Render Free. Brevo currently lists 300 sends/day on Free; account and sender approval still need setup.
- Atlas Free has a 512 MB hard storage limit and reduced throughput; bound replay retention and avoid unbounded operations.
- Vercel Hobby has a non-commercial-use restriction. Confirm eligibility; if the project use is outside that scope, choose another genuinely free eligible host rather than assuming Hobby applies.

Provider limits verified against current docs: [Render Free](https://render.com/docs/free), [Render outbound ports](https://render.com/docs/outbound-connections), [Brevo plans](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans), [MongoDB Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/), and [Vercel terms](https://vercel.com/legal/terms).

## Overall MVP acceptance

- An interviewer registers, verifies email, logs in, and is restored from a valid access token.
- The interviewer creates an interview and obtains a safe invite URL.
- A candidate opens that URL without an account, enters a display name, and joins only that interview.
- Interviewer and candidate see the same live editor state in separate browsers; reconnect does not silently fork the session.
- Unauthorized users cannot read or mutate interview data; candidates cannot read notes or manage interviews.
- Deployed frontend and backend pass their health and journey checks with documented free-tier limitations.
