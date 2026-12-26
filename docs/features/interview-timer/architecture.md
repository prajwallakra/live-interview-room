# Interview timer architecture

## Existing

There is no timer code or interview persistence.

## Proposed

Store small authoritative timer state on Interview: status, deadlineAt, pausedRemainingMs, and update timestamp. Socket handlers require an interviewer identity and interview ownership. Server broadcasts the canonical state after each transition; clients never submit a trusted remaining-time value. If timer operations are REST-only initially, use authenticated `PATCH /api/interviews/:id/timer` and the same server state service.

Test transitions and ownership at service/API level plus reconnect sync with a socket test. Deploy together with room events and verify after browser refresh and Render restart. Avoid a background job for a simple countdown; compute from timestamps.
