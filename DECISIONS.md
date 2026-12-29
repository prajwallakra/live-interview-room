# Live Interview Room · Engineering decisions

## HTTP API

Prefix every path with `/api`. GET `/health` checks availability. Interview routes check ownership against the JWT subject. Guests need no account.

| Feature | Method and path | Purpose |
|---|---|---|
| Authentication | POST `/auth/register` | Register and attempt OTP delivery |
| | POST `/auth/verify-otp`, POST `/auth/resend-otp` | Verify or resend |
| | POST `/auth/login`, POST `/auth/google` | Password or Google ID token to JWT |
| | GET `/auth/me` | Read own profile |
| Management | POST, GET `/interviews` | Create or list by title, date, status and page |
| | GET, DELETE `/interviews/:id` | Read or soft-delete a non-live interview |
| | PATCH `/interviews/:id/problem-statement` | Edit before start |
| | POST `/interviews/:id/send-invitation` | Email current link via Brevo |
| | POST `/interviews/:id/regenerate-invitation` | Rotate before start. Guest removal requires `replaceAdmitted: true` |
| | PATCH `/interviews/:id/cancel` | Cancel a scheduled interview |
| Admission | POST `/invites/resolve`, POST `/invites/join` | Resolve role, then admit or recover one guest |
| Live room and timer | PATCH `/interviews/:id/start` | Start with a valid guest |
| | PATCH `/interviews/:id/end` | Finalize early |
| Private notes | GET, POST `/interviews/:id/notes` | Read or append during or after an interview |
| | PUT, DELETE `/interviews/:id/notes/:noteId` | Edit or delete one entry |
| Replay | GET `/interviews/:id/replay` | Read history after termination |

## MongoDB collections and indexes

All have `_id`, `createdAt` and `updatedAt`. Indexes below are schema declarations.

- **users** — `name`, unique `email`, optional bcrypt `passwordHash`, unique sparse `googleId`, `authProviders`, `emailVerified`.
- **otps** — indexed `email`, unique pair `(email, purpose)`, HMAC `otpHash`, `attempts`, `maxAttempts`, `lastSentAt`, `consumedAt`. TTL on `expiresAt` (0 seconds). Verification checks expiry before TTL cleanup.
- **interviews** — `interviewerId`, `title`, `description`, `problemStatement`, `durationMinutes`, `programmingLanguage`, `status`, `scheduledAt`, `startedAt`, `endedAt`, `deletedAt`. Dashboard indexes are `(interviewerId, createdAt↓, _id↓)` and `(interviewerId, status, createdAt↓, _id↓)`.
- **Within interviews** — unique `invitationTokenHash`, `invitationExpiresAt`, `invitationEmailAt`, `consumedAt`, `candidateName`, unique sparse `guestHash`, `guestExpiresAt`, optional `revokedGuestHashes`. Binary `codeSnapshot` and `replayData` share `snapshotRevision` and `snapshotSavedAt`.
- **private_notes** — unique `interviewId`, `interviewerId`, `__v`, `deletedRequestIds` and ordered `entries` with ID, request UUID, content, phase, remaining milliseconds and dates. Legacy `content` converts on the first successful write.

<div style="break-before: page"></div>

## Room access and timing

A single Express and Socket.IO process owns room state, timers and finalization locks. This avoids distributed coordination but requires one backend instance. The two identities are the owner and one guest, even across multiple sockets.

Invitations use 32 random bytes. MongoDB stores SHA-256 digests of invitation and guest credentials. Recovery requires both originals and preserves the guest expiry. A conditional write rotates the link and clears admission together. Revoked guest hashes prevent reuse while waiting. The server disconnects the old guest's tabs and checks admission again before sharing live content.

The deadline is MongoDB's `startedAt` plus `durationMinutes`. A monotonic clock tracks MongoDB time between samples. `timer:sync` carries deadline, server time, phase and read-only state. Uncertain time blocks edits. Only confirmed expiry triggers automatic ending. Startup and reconnection recover live deadlines. Manual and automatic ending share a finalizer that freezes edits, flushes the final revision, confirms the database transition and releases the room.

## Live collaboration

Yjs merges concurrent edits without making one participant's full text replace the other's. Each Monaco model uses LF so its offsets match `Y.Text("code")`. `y-monaco` binds the model and local undo history tracks binding edits.

- One server `Y.Doc` per live interview restores a valid snapshot or starts from the template when no snapshot exists. On join or reconnect, `doc:sync` exchanges a state vector for missing changes.
- `doc:update` carries binary edits. The client queues dependent changes and retries rate limits. The server checks room credentials, rate, size, dependencies and plain text in a disposable document. It rechecks the deadline before applying. Only integrated changes go to other authorized sockets. Remote changes never echo back.
- The owner changes language via `workspace:language`. `workspace:state` distributes language and presence without replacing code. Limits include 64 KiB per update, 100,000 UTF-16 units of text and 512 KiB per snapshot.
- `SnapshotWriter` serializes writes per interview, debounces for 750 ms and schedules a save within five seconds of continuous editing. Revision guards prevent stale writes. Failed saves retry. `doc:save` distinguishes pending, saved and retrying states.

## Replay and private notes

A Yjs snapshot restores shared state but lacks the timed, attributed steps needed for playback. The server records initial code and language, then sequences accepted text changes and language switches by actor and nondecreasing elapsed milliseconds. Each text change retains a common prefix, deletes and inserts the changed span, and preserves the suffix. Offsets use UTF-16.

SnapshotWriter saves the recording, code and language in one revision-guarded write. Playback checks revision, order, bounds and digest, then seeks using in-memory checkpoints. At the 2 MiB budget or 30,000 events, recording keeps a partial prefix and live editing continues. Older interviews can have no recording.

Notes stay outside sockets, code and replay. Request UUIDs prevent duplicate creation. The first write uses `If-None-Match: *`. Later writes use `If-Match` with the timeline ETag. A stale version returns 412 so the owner can compare drafts.

## Scope and known limits

**Cut from this version.** Code execution, timer pause or extension, multi-server coordination and cross-device guest recovery.

**Limitations.** A crash can lose edits since the last confirmed save. A long wait consumes the guest's fixed lifetime of duration plus 30 minutes from admission. Unsaved note drafts live only in memory.

**Known bugs.** No unresolved defect was verified in this documentation review.
