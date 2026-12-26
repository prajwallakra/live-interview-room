# Candidate joining design

## Pages and flow

- `/join/[inviteToken]`: validate link, request display name, submit join, then show waiting/room state.
- Show distinct expired/revoked/not-found and network-failure states without showing internal database details.
- Candidate never sees auth login/register screens as a prerequisite.
- Keep the long invitation token in the URL only for initial exchange. After join, use a short-lived room credential in memory for socket/API authorization; do not put that credential in URLs or logs.

## Proposed API and socket contract

- `POST /api/invites/:token/join` with `{ displayName }` → safe interview summary and scoped guest credential.
- `GET /api/guest/interviews/:id` with guest credential → candidate-visible room summary.
- Socket `room:join` uses guest credential; server replies `room:joined` or `room:error`.
- Candidate must not receive private notes, owner-only controls, or JWT for an interviewer account.
