# Interview management design

## Screens

- `/dashboard`: upcoming/recent interviews, create action, empty state.
- `/interviews/new`: title and optional scheduled time; keep the first MVP form short.
- `/interviews/[id]`: status, invite action/copy affordance, candidate waiting state, and room entry.
- Confirm cancellation; display timestamps in local timezone while sending ISO UTC values.

## Proposed REST

- `POST /api/interviews` — create owned interview.
- `GET /api/interviews` — current owner's records, newest first.
- `GET /api/interviews/:id` — owner-only detail.
- `PATCH /api/interviews/:id` — title/schedule only while allowed by state.
- `POST /api/interviews/:id/invite` — create or rotate invitation and return link once.
- `POST /api/interviews/:id/cancel` — idempotent cancellation transition.

Use safe response DTOs and shared Zod schemas. Never accept `interviewerId` as authority from the request body. Return 404 for non-owned IDs to avoid leaking existence.
