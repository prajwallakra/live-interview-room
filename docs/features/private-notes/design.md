# Timeline layout and draft recovery

## Placement and privacy

The authenticated interview details page keys its contents by account and interview. `interview-details.tsx` keeps the notes panel mounted as a sibling of the room across live and ended states. The owner grid places the timeline below the problem on the left, with Monaco on the right. On mobile, participants, problem, notes and editor stack in order. Ending removes the live workspace while retaining the notes panel on the details page.

The shared workspace, editor and candidate components never receive note data. The panel renders plain text with line breaks, a character count, privacy label, scrollable list and status announcements. Timestamps come from the [server response](architecture.md#http-contract). The panel uses the existing countdown formatter once per render without starting a timer or estimating capture from browser time.

## Frontend responsibilities

Under `frontend/src/features/private-notes/` each layer has a distinct role.

| File | Responsibility |
| --- | --- |
| `components/private-notes-panel.tsx` | Ordered entries, timestamp badges, new-note form, independently keyed editors, comparisons and delete confirmation |
| `hooks/use-timeline.ts` | Load and refresh the timeline, bind the queue to the owner, retain the composer and manage creation retries |
| `hooks/use-private-notes.ts` | Bind one editor to its session, lifetime and connectivity events |
| `services/note-session.ts` | Per-entry drafts and debounce timers, one shared queue, recovery, version checks and request UUID |
| `services/private-notes.api.ts` | Authenticated GET, POST, PUT and DELETE using the existing interview API helper and 15-second timeouts |
| `types/private-note.types.ts`, `utils/notes.ts` | Entry and timeline types, save states, 10,000-unit text limit and error classification |

## Creation and editing

- GET loads the timeline without creating a document. A failed load or refresh retries the read. A new entry requires nonblank text and **Add note**. New text stays in memory until submission. The server also accepts an empty string for clearing existing content.
- A creation attempt gets a UUID. Explicit retries reuse it after network loss, a 412 refresh or a 503. A successful response or explicit discard clears it. An ambiguous POST offers Retry. A 503 disables submission for the server's Retry-After seconds, defaulting to two. A draft begun live requires confirmation if submitted after the UI transitions to ended.
- Each open editor tracks its own saved baseline, draft, attempted text, pending delete and 800 ms debounce. Leaving the panel or ending the interview requests a flush. A slow response advances only the saved baseline. Newer text stays in the editor and is saved separately.
- All reads and writes for the mounted timeline share a serial queue. At dispatch the queue checks the login and uses the latest document version. Entry identity, text and modification time must match the editor's baseline before using a newer tag. Even comparison reads are queued to avoid publishing stale responses.

## Recovery decisions

| Condition | Behavior |
| --- | --- |
| Another entry changed | On 412, refresh once and retry an edit or delete only if its target still matches. A creation conflict requires an explicit timeline refresh. |
| Same target changed | Pause that editor. **Compare saved notes** loads current text. **Keep my draft** conditionally resubmits against the reviewed baseline. **Load saved notes** requires confirmation. Another change can conflict again. |
| Target deleted remotely | Preserve an open draft for review even if the entry disappears from the refreshed list. Allow discarding it. Never create an entry from a stale PUT. |
| Edit or delete outcome unknown | Retain the draft. Reconcile with GET after two seconds, on returning online or on Retry. Retry against an unchanged baseline. Matching attempted text can confirm a save if the draft still matches. Absence confirms a pending delete. Otherwise require comparison. |
| Confirmed delete | Pause debounce during confirmation. Cancel pending edits for that entry, wait for an in-flight save and delete conditionally. Unrelated drafts continue. |
| Size rejection | Keep the draft and show the limit. A late rejection of earlier text leaves a newer debounce or pending deletion intact. |
| Access denied | On 401, 403, 404 or 409, stop the timeline queue and remove cached notes from view. A changed login blocks queued writes. |

## Limits

Drafts and pending UUIDs live in memory only. Pagehide and unmount flushes are best effort. A hard reload, crash, login redirect or closed tab can lose an unsaved draft. Wait for Saved and check the timeline before resubmitting an ambiguous creation after reload. Other tabs discover changes or access loss on requests. There is no background notes subscription. Notes never block timer expiry, final code persistence or interview termination.
