# Interview timer design

## UI

Show a clear remaining-time display. Interviewer has start/pause/resume/end controls; candidate is read-only. Confirm ending. Show connection/re-sync state instead of presenting a stale local value as authoritative.

## Proposed events

- Interviewer → server: `timer:start { durationSeconds }`, `timer:pause`, `timer:resume`, `timer:stop`.
- Server → room: `timer:sync { state, startedAt, deadlineAt, pausedRemainingMs, serverNow }`.
- Server validates state transitions and duration bounds. Client derives remaining time from server-provided deadline and resyncs on reconnect.
