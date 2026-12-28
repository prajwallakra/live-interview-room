# Implementation and deployment plan

## Current status

| Feature | Status | Verified scope |
| --- | --- | --- |
| 1. Authentication | Complete | Registration, email verification, login and authenticated access |
| 2. Interview management | Complete | Owner dashboard, invitations and lifecycle |
| 3. Candidate joining | Complete | Single-use admission, scoped recovery and room authorization |
| 4. Live collaboration | Complete | Monaco, Yjs, Socket.IO, language changes and MongoDB recovery |
| 5. Interview timer | Complete | Server deadline, synchronized countdown and automatic finalization |
| 6. [Timestamped private notes](features/private-notes/feature.md) | Complete locally through timeline Milestone 6 | Owner-only GET, POST, PUT and DELETE, server capture, legacy conversion, independent autosave, idempotent retries and cross-tab recovery |
| 7. Session replay | Planned | Requires ordered edit history and an owner-only review interface |

Feature 6 passed local regression with 127 backend, 27 frontend unit and 27 Chromium tests. Production verification remains pending. After approval, confirm [`private_notes.interviewId_1` is UNIQUE and READY](features/private-notes/architecture.md#production-index-gate). Release the matching client and API together because the old whole-document writes are retired. Complete the [production smoke test](features/private-notes/feature.md#production-smoke-test-after-approval) before recording deployment as verified.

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
