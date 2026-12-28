# Live Interview Room architecture

## Current repository state

Frontend routes live in `frontend/src/app`. Feature components, hooks, types and API calls live under `frontend/src/features/{authentication,interview-management,candidate-joining,live-collaboration,interview-timer,private-notes}`. Shared icons, branding and API origin live in `frontend/src/shared`.

Express mounts HTTP routes and Socket.IO in `backend/src/server.ts`. The same feature names are used under `backend/src/modules`. Shared database connection, JWT configuration and middleware, health routes, token hashing and Brevo transport live in `backend/src/shared`. Backend tests mirror feature names under `backend/test`.

- Authentication supports password and Google login, email OTP verification, resend and JWT profile access. OTP delivery supports SMTP or Brevo.
- [Interview management](features/interview-management/design.md) includes creation, filtering, pagination, cancellation and optional invitation email.
- [Candidate joining](features/candidate-joining/architecture.md) handles single-use admission, guest credentials and authenticated room connections.
- MongoDB stores User, Otp and Interview documents. Owner-only start and end controls are implemented. [Live editing](features/live-collaboration/architecture.md) uses one Socket.IO server with a live Yjs document per interview and a latest snapshot in MongoDB. The server enforces interview deadlines and synchronizes the countdown.
- [Timestamped private notes](features/private-notes/architecture.md) use an owner-only HTTP API for live and ended interviews. The server captures remaining time from the existing interview clock. Each tab keeps independent in-memory drafts and one queue per mounted timeline. Replay remains planned.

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

### Data model

- `User` and `Otp` remain as implemented.
- `Interview`: interviewer reference, title, status, invitation token hash, expiry, candidate display name once joined, room/session identifiers, start time, duration, snapshot, created/updated timestamps. Keep status and timer updates server-owned.
- `PrivateNote` stores one ordered timeline per interview in `private_notes`. The unique `interviewId_1` index protects first creation. Document ETags protect later writes. Retired creation UUIDs prevent delayed retries from restoring deleted entries. Single-note records convert on their first successful mutation.
- Proposed `InterviewEvent` (or a compact embedded event list if measured volume remains tiny): interview ID, ordered sequence, timestamp, actor kind, event type, and sanitized payload for replay. Add periodic editor snapshots if replaying from the start becomes slow.
- The latest Yjs snapshot restores the editor. Replay will need separate history.

### Real-time boundaries

- Attach `new Server(httpServer, ...)` to the existing HTTP server; use the same production origin/CORS policy as REST.
- Validate the interview and participant credential on room join. Do not accept an arbitrary room ID as authorization.
- Namespace events by interview room. The server validates payload shape, actor, membership, and ownership before broadcasting or persisting.
- Private notes and metadata stay outside candidate APIs, Socket.IO, Yjs, code snapshots and replay. The owner panel sits below the problem statement and remains mounted when the shared editor closes.
- Timer state is authoritative on the server. Clients render server timestamps and reconcile on reconnect.
- Replay uses ordered, bounded edit events or snapshots; it is not a recording of private notes or secrets.

## Important constraints and risks

- Render Free web services spin down after 15 idle minutes and take about a minute to wake. Incoming WebSocket messages count as activity, but idle periods and restarts still disrupt rooms. Treat this as a demonstration deployment, not a dependable production interview service.
- Render Free blocks outbound SMTP ports 465 and 587; use an HTTPS transactional email API for the deployed backend. Brevo currently documents 300 sends per day on its Free plan. Validate account/sender setup before relying on it.
- MongoDB Atlas Free clusters have a 512 MB storage cap and other throughput/operational limits. Replay event retention must be bounded and tested against this small budget.
- Vercel Hobby is restricted to personal, non-commercial use in its terms. Confirm project eligibility before using it; do not assume all public/commercial demos qualify.
- Free-tier terms and quotas change. Recheck provider pages when creating accounts and before deployment.

## Deployment environment outline (proposed)

Backend: `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_URL`, plus `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` for invitations. Frontend: `NEXT_PUBLIC_API_URL`; never put backend secrets in `NEXT_PUBLIC_*`. Keep local `.env` files untracked and configure deployment secrets through provider dashboards.

Current provider references: [Render Free services](https://render.com/docs/free), [Render outbound connection limits](https://render.com/docs/outbound-connections), [Brevo Free plan](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans), [Atlas Free cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/), and [Vercel Hobby terms](https://vercel.com/legal/terms).
