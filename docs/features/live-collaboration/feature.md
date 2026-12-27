# Live collaboration feature

## Current implementation

Milestone 1 implements the interview lifecycle. The owner starts the interview on the existing details page after a candidate has been admitted with a valid guest session. A connected candidate automatically sees the live problem and language. Both roles can refresh while live. Ending requires owner confirmation in the UI and permanently closes the room.

Milestones 2 and 3 connect the live Monaco editors through one in-memory Yjs document. Both participants see the same starter code and can edit simultaneously. Hiding, reopening, refreshing and reconnecting load server-accepted changes while the same backend process remains live. Each editor mount starts a new local undo history. Unacknowledged edits can be lost. Milestone 5 restores the last saved document after a backend restart and saves the final code before closing an interview.

| Milestone | Progress |
| --- | --- |
| 1. Interview lifecycle | Implemented |
| 2. Monaco and local Yjs compatibility | Implemented |
| 3. Server-side collaborative document | Implemented |
| 4. Shared workspace | Implemented |
| 5. Persistence and reconnection | Implemented |
| 6. Final regression and review | Reviewed locally |

## Milestone 4 — Shared workspace

Both participants see a live status, interview title, participant connectivity, problem statement and shared editor after start. The interviewer can switch the language for both editors and end the interview. Changing language preserves the current code and each mounted editor’s undo history. On smaller screens, the participant list and scrollable problem appear above the editor.

## Acceptance

- Two clients join only after authorization and see each other.
- Concurrent edits converge in both editors.
- Disconnect/reconnect rehydrates a consistent editor state.
- Candidate and interviewer receive only room-safe data; notes remain private.
- Socket integration and two-context Chrome tests passed locally. Deployed verification is pending.

## Milestone 5 — Persistence and recovery

Both roles see the server save status. Refresh and reconnect use the current server document. A restarted process restores the latest saved code and language, including a deliberately empty editor. If final saving fails, the interview stays live and the owner can retry ending it. A sudden restart can lose unsaved edits. Ended interviews remain closed. The final snapshot provides no replay or post-interview code endpoint.
