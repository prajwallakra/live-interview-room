# Live Interview Room architecture

## Current repository state

This document separates code confirmed in the repository from the proposed product architecture. The working tree currently has backend authentication work that is not yet committed; `main` and `origin/main` are at `5c10ab8` (`feat(auth): implement registration and email verification`). Preserve that history and commit the current local work before beginning a feature implementation.

### Confirmed implementation

- **Frontend:** Next.js App Router, React, TypeScript, Tailwind CSS 4. The only app page is the untouched create-next-app landing page. The layout still has starter metadata. There are no product pages, API client, forms, auth state, or browser tests.
- **Backend:** Express 5 and TypeScript with NodeNext resolution. `server.ts` connects to MongoDB, installs JSON and CORS middleware, and mounts `/api/health` and `/api/auth` routes.
- **Authentication API:** `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/verify-otp`, `POST /api/auth/resend-otp`, and protected `GET /api/auth/me` are present in the working tree. Registration uses bcrypt and stores only a password hash; email verification uses a separate OTP model and service; login signs an HS256 JWT; auth middleware validates a Bearer token and Mongo ObjectId `sub`.
- **Email:** The current email service uses Nodemailer over SMTP. This works for local SMTP environments; Render Free blocks outbound SMTP ports 25, 465, and 587, so deployment needs an HTTPS email API adapter.
- **MongoDB models:** `User` and `Otp` only. There is no interview, invite, session, notes, or replay model.
- **Dependencies:** Socket.IO is installed but is not attached to the HTTP server. Yjs, y-monaco, and Monaco are not installed. Their presence in the product preferences must not be mistaken for implementation.
- **Tests:** Node's built-in test runner with `tsx` covers OTP service behavior, auth service/login, and JWT middleware. These are primarily unit tests with mocked model calls. There are no route-level integration tests, frontend tests, or end-to-end tests.
- **Deployment:** No `vercel.json`, `render.yaml`, Docker config, CI workflow, deployment environment files, or documented deployment procedure exists. `next.config.ts` is app configuration, not deployment setup.
- **Project docs:** `README.md` and `DECISIONS.md` are empty. They are intentionally left unchanged by this audit.

## Target architecture (proposed)

```text
Interviewer browser (Next.js) ── HTTPS REST + access JWT ──┐
Candidate browser (Next.js) ── invite + short-lived guest credential ─┤
                                                               ▼
                                      Express API + Socket.IO on one Node HTTP server
                                          │             │
                                          │             └── HTTPS email API (Brevo)
                                          ▼
                                        MongoDB Atlas
```

Keep one backend service and one shared Mongo database for the two-day MVP. REST owns durable records and authorization. Socket.IO owns room presence, collaborative document synchronization, and timer events. Do not split services or add a queue in this deadline.

### Identity and authorization

- Interviewers authenticate with the existing email/password flow and a short-lived access JWT. Protected HTTP and interviewer Socket.IO actions derive the user ID from the verified JWT `sub`; never from client-provided user IDs.
- Candidates have no User record. A high-entropy invitation token identifies an interview, and a join endpoint validates it and issues a short-lived guest room credential. Store only a hash of the long-lived invitation token. The guest credential grants only the candidate's one room and limited actions.
- Every interview read/write checks `interviewerId` ownership. Candidate credentials cannot read interviewer notes or call management APIs.

### Proposed data model

- `User` and `Otp` remain as implemented.
- `Interview`: interviewer reference, title, status, invitation token hash, expiry, candidate display name once joined, room/session identifiers, timer state, private notes, created/updated timestamps. Keep status and timer updates server-owned.
- `InterviewEvent` (or a compact embedded event list if measured volume remains tiny): interview ID, ordered sequence, timestamp, actor kind, event type, and sanitized payload for replay. Add periodic editor snapshots if replaying from the start becomes slow.
- Live Yjs document state should be treated separately from durable replay history. Persist Yjs updates or snapshots only if the chosen implementation needs recovery; do not assume a Socket.IO connection itself is persistence.

These are proposals, not existing schemas. Finalize the smallest schema before implementation and document changes in feature-specific architecture notes.

### Real-time boundaries

- Attach `new Server(httpServer, ...)` to the existing HTTP server; use the same production origin/CORS policy as REST.
- Validate the interview and participant credential on room join. Do not accept an arbitrary room ID as authorization.
- Namespace events by interview room. The server validates payload shape, actor, membership, and ownership before broadcasting or persisting.
- Interviewer notes never enter candidate-visible room broadcasts.
- Timer state is authoritative on the server. Clients render server timestamps and reconcile on reconnect.
- Replay uses ordered, bounded edit events or snapshots; it is not a recording of private notes or secrets.

## Important constraints and risks

- Render Free web services spin down after 15 idle minutes and take about a minute to wake. Incoming WebSocket messages count as activity, but idle periods and restarts still disrupt rooms. Treat this as a demonstration deployment, not a dependable production interview service.
- Render Free blocks outbound SMTP ports 465 and 587; use an HTTPS transactional email API for the deployed backend. Brevo currently documents 300 sends per day on its Free plan. Validate account/sender setup before relying on it.
- MongoDB Atlas Free clusters have a 512 MB storage cap and other throughput/operational limits. Replay event retention must be bounded and tested against this small budget.
- Vercel Hobby is restricted to personal, non-commercial use in its terms. Confirm project eligibility before using it; do not assume all public/commercial demos qualify.
- Free-tier terms and quotas change. Recheck provider pages when creating accounts and before deployment.

## Deployment environment outline (proposed)

Backend: `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_URL`, plus email API key and verified sender once SMTP is replaced for Render Free. Frontend: `NEXT_PUBLIC_API_URL`; never put backend secrets in `NEXT_PUBLIC_*`. Keep local `.env` files untracked and configure deployment secrets through provider dashboards.

Current provider references: [Render Free services](https://render.com/docs/free), [Render outbound connection limits](https://render.com/docs/outbound-connections), [Brevo Free plan](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans), [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/), and [Vercel Hobby terms](https://vercel.com/legal/terms).
