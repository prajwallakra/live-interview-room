# Session replay design

## UI

Completed interview detail has a Replay action. Replay view includes play/pause, timeline/scrubber only if event checkpoints are reliable, and a clear read-only label. First version may offer play/pause and restart rather than a complex seek bar.

## Proposed API and event stream

- During a session, persist sanitized editor operation events with monotonically increasing sequence numbers and server timestamps. Batch writes where safe.
- `GET /api/interviews/:id/replay` returns session metadata, bounded snapshots, and ordered operations to the owner.
- Never include notes or auth data. Clamp pagination/limits and reject arbitrary event payloads.
