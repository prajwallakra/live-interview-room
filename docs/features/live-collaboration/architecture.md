# Live collaboration architecture

## Existing

Socket.IO package exists; there is no Socket.IO server, event handler, room authorization, Yjs, y-monaco, Monaco, session persistence, or tests for socket behavior.

## Proposed

Attach Socket.IO to the existing `httpServer` in `server.ts`. Authenticate interviewer connections with existing JWT and candidate connections with the scoped guest credential; authorize the target Interview before joining a room. For collaborative editing, Yjs document updates and awareness messages flow through room handlers. Keep the server authoritative for membership and status, even where document merge is client CRDT-based.

Use interview ID room names only after authorization (for example `interview:<id>`). On disconnect, remove presence; on reconnect, resync document state. Persist snapshots/updates only to meet recovery/replay needs; do not write every keystroke blindly to a tiny free cluster. Test real Socket.IO client pairs and unauthorized joins, then verify two browser clients on Render. Render Free can wake slowly and restart, so reconnect handling is required.
