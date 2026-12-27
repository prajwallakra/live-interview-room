# Interview management architecture

## Existing dependencies

Interviewer identity comes from the existing User model and JWT middleware (`req.authUserId`). MongoDB is connected by the existing server startup. This feature does not modify authentication or database configuration.

## Implementation

- `backend/src/modules/interview-management/` contains the Mongoose model, Zod input schema, service, controller, and router.
- `frontend/src/features/interview-management/` contains API calls and dashboard/details UI.
- The server mounts the protected router at `/api/interviews`.
- Interview records store owner ID, interview details, status, and a unique invitation-token SHA-256 digest. The token digest has a unique index and is excluded from normal reads. Cancellation replaces the digest so the issued link is revoked.
- The service scopes lists by owner and item operations by both interview ID and owner.
- Safe DTO mapping is explicit; persistence documents are not serialized directly.

## Data compatibility and concurrency

The service maps MongoDB values `scheduled`, `live`, `ended`, and `cancelled` to API statuses `NOT_STARTED`, `LIVE`, `ENDED`, and `CANCELLED`. This preserves existing admission and room queries. Start and end transitions set startedAt and endedAt. An optional deletedAt marker hides soft-deleted records. New interviews require a problem statement. Older records remain readable.

Compound indexes start with interviewerId and optionally status, followed by descending createdAt and _id for deterministic paging. Link replacement matches the owner, current digest, scheduled status and absence of consumedAt in one atomic update. If candidate admission wins, replacement fails. If replacement wins, the old token no longer matches. The frontend shares a copy and email panel between creation and replacement and keeps the returned link in tab-scoped sessionStorage. The details view verifies the link through the existing resolve endpoint before displaying it again. Changing login clears the owner link cache. The server retains only the token digest. A missing or expired link requires confirmed regeneration.

## Tests and limits

Backend route tests exercise validation, JWT enforcement, owner scoping, create, list, cancellation, and safe token output. See [candidate admission](../candidate-joining/architecture.md) for single-use redemption, room access and the integration test setup.

## Invitation delivery

Set backend `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` (verified sender) and `CLIENT_URL` (the frontend origin reachable by the candidate). Set frontend `NEXT_PUBLIC_API_URL` to the backend origin. Invitations use the shared Brevo HTTPS transport even if the OTP provider is SMTP.

The server constructs the URL and reserves a 60-second cooldown per interview with an atomic update matching owner, token digest, status, expiry and absence of consumption. Failed sends release only the matching reservation. No candidate email address is saved in the interview. The plain-text message excludes the problem statement. Provider-side link tracking settings must be verified separately. A successful response means Brevo accepted the request, not that it reached the inbox.

Run `TEST_MONGO_PORT=27017 npm test` in backend with a local MongoDB. The admission integration suite exercises pagination, owner checks, concurrent sends, failed delivery and single-use redemption with a mocked Brevo transport.
