# Live collaboration design

## Room UI

Interview room has a top status/participant bar, shared editor as the main area, timer/status affordance, and interviewer-only notes area. Candidate sees a waiting screen until admitted. Connection states: connecting, connected, reconnecting, and room closed.

## Proposed Socket.IO events

- Client → server: `room:join`, `doc:sync`, `doc:update`, `presence:update`, `room:leave`.
- Server → client: `room:joined`, `doc:sync`, `doc:update`, `presence:update`, `room:error`, `session:ended`.
- Every payload has interview ID only as a selector, never as authorization. Server checks verified actor and room membership.
- Keep event payload limits/rate controls; reject malformed updates. Do not broadcast arbitrary client HTML or private notes.

Editor choice: Monaco is a product preference and not installed. Verify Next client-only loading and Yjs/y-monaco compatibility in an isolated spike before committing to that integration.
