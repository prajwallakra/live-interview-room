# Private notes design

## UI

Provide an interviewer-only notes panel with autosave debounce or an explicit Save button, saving/saved/error state, and no candidate-facing placeholder that leaks note presence. Avoid autosave on every keystroke.

## Proposed API

- `GET /api/interviews/:id/notes` → `{ notes, updatedAt }`.
- `PATCH /api/interviews/:id/notes` with `{ notes }` → saved safe result.
- Enforce a bounded text length and plain text for the two-day MVP. No Socket.IO notes event. No notes in replay payloads.
