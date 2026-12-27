# Interview management design

## Screens

- `/dashboard`: profile menu, owner-only cards, status filters, pagination and a creation dialog. The dialog requires a title, problem statement and duration. Language defaults to JavaScript. Scheduling is optional.
- `/interviews/[id]`: owner-only interview details and cancel action.
- After creation, copy the single-use link or email it to one candidate before dismissing the confirmation. Failed email attempts leave the link available for retry or copy.

## API

- `POST /api/interviews` — create owned interview.
- `GET /api/interviews?page=1&status=all` — six items per page, newest first. Filters accept `all`, `scheduled` (Not Started), `live` and `ended`. Cancelled interviews appear under All. The response includes items, per-status counts, page and pageSize. Omitting both parameters preserves the existing array response.
- `POST /api/interviews/:id/send-invitation` — accepts JSON with `email` and the original `token`. Returns 200 on provider acceptance, 400 on invalid input, 404 for unavailable invitations, 429 during cooldown and 503 for delivery errors.
- `GET /api/interviews/:id` — owner-only detail.
- `PATCH /api/interviews/:id/cancel` — mark an owned interview cancelled.

All endpoints require `Authorization: Bearer <access-token>`. Non-owned or invalid item IDs return 404. Validation accepts title (trimmed, 1–120 characters), optional problemStatement (1–10,000 characters when supplied for compatibility with older clients), optional description (up to 2,000 characters), duration (integer 1–480 minutes), programming-language label (1–40 characters), and optional ISO date/time.

## Candidate invitation

The API creates a 32-byte random base64url token, hashes it with SHA-256, and stores only the hash. The response includes `${CLIENT_URL}/join/<token>` once. Listing and details cannot reconstruct it. Cancellation replaces the stored hash to revoke the link. Invitations expire 24 hours after creation or the scheduled start, whichever is later. Legacy records without expiry cannot be redeemed. Candidate admission consumes the invitation atomically. See [candidate joining](../candidate-joining/design.md).
