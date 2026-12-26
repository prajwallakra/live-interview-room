# Session replay architecture

## Existing

No replay implementation exists. `src/replay` is an empty directory; Socket.IO is not initialized.

## Proposed

Introduce `InterviewEvent` only after collaboration event shape is known. Store interview reference, sequence, timestamp, actor kind, event type, and validated bounded editor operation. Index `{ interviewId: 1, sequence: 1 }`. Store occasional full code snapshots to bound reconstruction work. Keep interview ownership checks on replay REST reads. Avoid persisting Yjs awareness/presence or private notes.

Tests cover operation ordering, snapshot-to-final reconstruction, malformed/oversized event rejection, event retention, and owner access. Deploy replay after a deployed collaboration session can generate and persist replay data; test a fresh session end to end.
