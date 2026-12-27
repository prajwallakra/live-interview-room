# Interview management design

## Screens

- `/dashboard`: profile menu, owner-only cards, status filters, pagination and a creation dialog. The dialog requires a title, problem statement and duration. Language defaults to JavaScript. Scheduling is optional.
- `/interviews/[id]`: owner-only interview details, invitation status, and confirmed actions to replace an unused link or cancel before the interview starts.
- After creation, copy or email the link from the confirmation or the details page in the same tab. Confirming regeneration updates the link and opens the email dialog. Failed email attempts leave the link available for retry or copy.

## API

- `POST /api/interviews` — create owned interview.
- `GET /api/interviews?page=1&limit=6&status=all` — newest first, with defaults shown. Page ranges from 1 to 100000 and limit from 1 to 50. Filters accept `all`, `NOT_STARTED`, `LIVE`, `ENDED`, `CANCELLED` and the legacy stored status names. Cancelled interviews appear under All. Even with no query, data contains `items`, date-filtered owner `counts` (all, notStarted, live, ended, cancelled) and `pagination` (page, limit, filtered total, totalPages).
- Optional list parameters `dateField` (createdAt or scheduledAt), `from` (inclusive) and `until` (exclusive) accept ISO instants for the range. The dashboard converts local calendar dates to midnight through the beginning of the following day. Unscheduled interviews are omitted when a scheduled range is active.
- `DELETE /api/interviews/:id` removes the owner's interview from list, counts and details. Live interviews return 409. Scheduled interviews are cancelled and waiting sockets disconnected. Completed sessions retain their final snapshot.
- `POST /api/interviews/:id/regenerate-invitation` — replaces a pending or expired unused invitation before start. Returns a new link once. Conflicting state returns 409.
- `POST /api/interviews/:id/send-invitation` — accepts JSON with `email` and the original `token`. Returns 200 on provider acceptance, 400 on invalid input, 404 for unavailable invitations, 429 during cooldown and 503 for delivery errors.
- `GET /api/interviews/:id` — owner-only detail.
- `PATCH /api/interviews/:id/cancel` — cancel before start. Repeating cancellation is safe. Live and ended interviews return 409.

All endpoints require `Authorization: Bearer <access-token>`. Non-owned or invalid item IDs return 404. Validation accepts title (trimmed, 1–120 characters), required trimmed problemStatement (1–10,000 characters), optional description (up to 2,000 characters), duration (integer 1–480 minutes), optional programming-language label (1–40 characters, default JavaScript), and optional ISO date/time.

## Candidate invitation

The API creates a 32-byte random base64url token, hashes it with SHA-256, and stores only the hash. The response includes `${CLIENT_URL}/join/<token>` once. Listing and details cannot reconstruct it. Cancellation replaces the stored hash to revoke the link. Invitations expire 24 hours after link generation or the scheduled start, whichever is later. Legacy records without expiry cannot be redeemed. Candidate admission consumes the invitation atomically. See [candidate joining](../candidate-joining/design.md).
