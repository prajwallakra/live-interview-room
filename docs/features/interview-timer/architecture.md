# Interview timer architecture

## Start and recovery

1. The authenticated owner calls `PATCH /api/interviews/:id/start`. The conditional update checks ownership, scheduled status, consumed admission and unexpired guest access. MongoDB sets `startedAt` with `$currentDate`.
2. The controller registers the interview with `timersFor(io)` and publishes the live room. Both the registry and document loader use `deadlineAt(startedAt, durationMinutes)`, equivalent to `startedAt.getTime() + durationMinutes * 60_000`. No per-second values are stored.
3. The registry in `backend/src/modules/interview-timer/services/timer.ts` keeps one timeout and one in-flight evaluation per ID, independent of document eviction. The timeout wakes a clock check. Only confirmed expiration triggers automatic termination.
4. After MongoDB connects, startup scans non-deleted live interviews before listening. A connection event and a 60-second scan also reconcile live rows. Scans share in-flight work. Periodic scans preserve retry backoff. Reconnection can retry early. Invalid timing metadata leaves the document read-only and requires investigation.

## Clock safety

The shared `MongoClock` in `utils/deadline.ts` samples the existing connection's `hello.localTime` and measures elapsed time with Node's monotonic clock. At receipt the estimated range is MongoDB time through MongoDB time plus the round trip. Both bounds advance by monotonic elapsed time. The midpoint drives display estimates.

- Only an upper bound strictly before the deadline permits editing. A range straddling the deadline is uncertain. A lower bound at or beyond the deadline confirms expiration.
- Concurrent refreshes share a request. A one-second timeout aborts slow requests. Invalid samples and round trips over 500 ms are rejected. A valid sample can serve for less than 120 seconds, with refresh due after 60 seconds. Failed refreshes can retry after one second.
- A forward jump over one second beyond the predicted upper bound suspends trust until confirmed by a consistent sample or a return to the trusted range. The clock preserves its confirmed lower bound across refreshes. Missing, stale or contradictory references block edits. An estimate of zero alone cannot terminate an interview.
- Document and language handlers check the live session, verified identity, membership and credential expiry. They check the deadline before validation and again immediately before the authoritative mutation. Only the owner can change language. A missing timeout cannot grant editing rights.

## Finalization and durability

The owner end route and automatic expiration share `finalizeInterview()`. The scheduler uses the database owner ID. The service checks ownership, freezes the room, waits for the serialized snapshot writer and conditionally transitions the matching live revision to ended with majority write concern. This revokes guest access and records `endedAt`. The server then attempts notification, releases the saved document and disconnects sockets.

- Failed saves retain dirty revisions. A manual failure can resume editing only with a running clock. Overdue rooms stay read-only. Snapshot and automatic finalization retries back off independently up to 30 seconds.
- An ambiguous termination write keeps the room frozen even if a provisional read shows live. The owner can retry. Expiration also retries. A confirmed late commit allows cleanup without another transition.
- On a conflict the scheduler reads the database status with majority read concern. It retries live rooms and ended rooms with outstanding finalization work. This covers a manual write that commits between the provisional read and the conflict read. Successful finalization cancels the timeout.
- Uncertain time is checked again after 100 ms. An unavailable clock or disconnected database triggers a one-second retry. Temporary database loss can delay persistence while a trusted time reference remains usable.

## Process lifecycle

Startup makes three database connection attempts with one- and two-second delays and the configured driver selection timeout. SIGTERM or SIGINT stops scheduling and closes connections. Active finalizers get up to eight seconds before document flushing begins. Shutdown attempts the flush up to three times with one-second delays and waits for outstanding work within a 20-second overall budget. Unconfirmed saves or deadline overruns produce a nonzero exit. Shutdown leaves ongoing interviews live for recovery.
