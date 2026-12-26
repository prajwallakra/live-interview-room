# Interview timer feature

## Current implementation

No interview model, timer UI, timer API, or timer socket events exist.

## Proposed MVP

Interviewer starts, pauses, resumes, and ends an interview timer. Candidate sees the same remaining time, including after reconnect. Interview completion is separate from a browser-local countdown.

## Acceptance

- Timer state remains correct after refresh/reconnect.
- Only interviewer can change timer state.
- Both participants see synchronized time and stopped/paused state.
- Server-side transition tests cover start, pause, resume, stop, and repeated requests.
