# Live collaboration feature

## Current implementation

Socket.IO is a dependency, but `server.ts` only creates an HTTP server and never attaches a Socket.IO server. There are no rooms, collaboration models/events, Monaco/Yjs dependencies, or editor UI.

## Proposed MVP

Interviewer and candidate in one authorized interview room share a code editor and presence. Changes appear in both browsers, and reconnect restores a consistent document. Choose Yjs/y-monaco if a small proof validates in the available time; otherwise ship a clearly bounded synchronized-text MVP, not a claim of CRDT support.

## Acceptance

- Two clients join only after authorization and see each other.
- Concurrent edits converge (Yjs target) or the MVP explicitly disables simultaneous conflict-prone writes.
- Disconnect/reconnect rehydrates a consistent editor state.
- Candidate and interviewer receive only room-safe data; notes remain private.
- Socket integration tests and deployed two-browser smoke test pass.
