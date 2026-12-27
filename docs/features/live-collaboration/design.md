# Live collaboration design

## Milestone 1 contract

- `PATCH /api/interviews/:id/start` moves NOT_STARTED to LIVE. The owner sees a warning when remaining guest time is shorter than the configured duration. Neither start nor reconnect resets expiry.
- `PATCH /api/interviews/:id/end` moves LIVE to ENDED. The owner can end even after the candidate disconnects.
- Both endpoints use the existing Bearer JWT and require no body. They return the owner interview view, 401 for missing or invalid authentication, 404 for an invalid or non-owned ID and 409 for an ineligible transition.
- `room:joined` keeps the waiting payload unchanged. A live join or `interview:started` carries the participant-specific snapshot with LIVE status, startedAt, programmingLanguage and problemStatement. Both waiting views hide the problem. The existing owner-only management API continues to return the owner’s interview details.
- `interview:ended` carries interviewId, ENDED status and endedAt. A connected guest sees a completion page. The existing owner details view shows the final status.

## Milestones 2 and 3 — Shared editing

Waiting rooms stay editor-free. Both live views use the same editor component, language mapping and room connection. Monaco stays read-only until the initial sync succeeds. The character counter observes Y.Text. Local toolbar and keyboard undo/redo changes synchronize like typing. On rejection or a ten-second acknowledgement timeout the editor becomes read-only. Copy any unsent changes before hiding and reopening it to reload the authoritative text.

## Socket.IO document contract

- `doc:sync` takes only `{ stateVector }` with at most 8 KiB of binary Yjs data. The acknowledgement contains `{ ok: true, update }` with the missing state. A fresh document requests the full state.
- `doc:update` takes only `{ update }` after sync. The binary input limit is 64 KiB. The server acknowledges in-memory acceptance with `{ ok: true }` and sends `doc:update` with `{ update }` to other authorized sockets in the room.
- Requests require acknowledgement callbacks. Errors use `{ ok: false, error }`. Extra fields including room selectors or roles are rejected. The existing handshake remains the sole source of identity.
- Each participant identity gets a burst of 12 syncs and 100 writes, replenished by 2 syncs and 40 writes per second. Limits include 2,048 operations per update, 100,000 UTF-16 units of text, 512 Yjs client IDs and 512 KiB of encoded document state. Yjs client IDs identify editing instances, separate from the two participant identities.

## Milestone 4 — Workspace events

- The live interviewer sends `workspace:language` with exactly `{ language }` and an acknowledgement callback. The server checks room access and role, then validates against the 13 supported starter languages. The shared owner limit is six requests in a burst and one per second thereafter. Acknowledgements return `{ ok: true }` or `{ ok: false, error }` with `forbidden`, `invalid_language` or `rate_limited`.
- The server sends `workspace:state` with only `{ language, interviewer, candidate }`. The last two values are booleans. Participants cannot set their own presence. A live join also carries the current language in the existing `room:joined` payload.
- The selection changes highlighting and language services in place. It never inserts a template or executes code. Milestone 5 saves the selected language with the document.

## Milestone 5 — Save states

A successful document or language acknowledgement confirms acceptance into server memory. The separate server event `doc:save` carries only `pending`, `saved` or `retrying`. These describe server changes, excluding local edits still in transit. No revision or snapshot is sent with this event. The existing sync protocol supplies authorized clients with the necessary Yjs state.

The end action checks ownership before locking changes. A failed final flush returns HTTP 503 and retains the live session for retry. A successful end requires the flushed revision, live status and owner to match. The server sends the terminal event before removing the saved document and disconnecting both roles.

## Milestone 6 — Editing during finalization

The server emits `doc:ending` with a boolean to authorized live participants while it holds the final-save lock. Synchronized Monaco editors pause typing and undo/redo. The server independently refuses document and language changes. On a confirmed failure that leaves the interview live, the server releases the lock and resumes synchronized editors. An editor with a rejected or unconfirmed update stays read-only with instructions to copy unsent edits before reopening. A successful end removes the workspace.
