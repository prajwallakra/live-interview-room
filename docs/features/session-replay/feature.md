# Session replay feature

## Current implementation

The backend has an empty `src/replay` directory in the initial structure, but no replay files or implementation. There is no session/event persistence or replay UI.

## Proposed MVP

Interviewer can reopen a completed session and replay a sanitized sequence of editor changes. Replay is read-only and excludes private notes, passwords, OTPs, auth tokens, and unrelated room traffic.

## Acceptance

- Persisted events reconstruct the final editor contents in deterministic order.
- Owner-only access; candidate cannot request replay data.
- Replay can pause/play and reaches final state; no fabricated durability claims.
- Event payload size and retention are bounded for Atlas Free.
