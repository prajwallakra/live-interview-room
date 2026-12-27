# Interview timer

The interviewer starts a scheduled interview after a candidate has joined with a valid session. Both participants see the countdown in the live workspace. Time continues during disconnections, browser refreshes and backend downtime. The interviewer can end early. The server ends overdue interviews automatically, including rooms with no connected participants.

The duration is fixed at creation (1–480 whole minutes). There are no pause, resume or extension controls. The scheduled date and admission time do not start the clock.

## What participants see

- A countdown and text warnings at five minutes and one minute remaining. Short interviews start in the applicable warning range.
- A read-only editor during clock uncertainty, expiration or finalization. Participants with valid credentials can still synchronize the live document.
- An ended notification after the final snapshot and database transition succeed. Reconnection after termination cannot reopen the room.

## Operating limits

- Run one backend instance. Separate processes do not share document ownership, timers or finalization locks.
- A sleeping or offline server cannot send updates or finalize rooms. Recovery uses the original deadline. The recorded end time reflects the eventual database transition.
- Guest access expires at admission plus the interview duration plus 30 minutes. Waiting longer than 30 minutes can cut access short even if the session was valid at start. Reconnection does not renew credentials. Interviewer JWT expiration also applies.
- Hard termination can lose edits accepted since the last successful snapshot. The browser countdown can differ slightly between participants because of network latency or background tab throttling.
- No new environment variables, schema migration or external scheduler are required.

See [architecture and recovery](architecture.md) and [workspace integration](design.md).

## Local verification

Use an isolated local MongoDB instance and set `TEST_MONGO_PORT` to its port. The database suites skip integration cases without that variable.

1. In `backend/`, run `npm test`, `npm run typecheck` and `npm run build`.
2. In `frontend/` with Node 24, run `node test/timer.test.mjs`, `npm run lint`, `npx tsc --noEmit` and `npm run build`.
3. From the repository root, run `node frontend/test/session.browser.mjs` with `playwright-core` available and `CHROMIUM_PATH` set to a compatible executable. The suite uses separate participant contexts and simulated clock phases.
4. For a real deadline check, run the compiled backend against the disposable database. Start a one-minute room, edit from both sides, restart during the minute and verify the original deadline, restored code, both end notifications and final saved revision. Separately leave a live room offline past its deadline and confirm startup ends it.
