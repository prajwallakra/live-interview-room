# Interview management feature

## Existing implementation

The MVP supports authenticated interview creation, owner-scoped listing and detail, date filtering, soft deletion, cancellation, and one-time invitation-link delivery at creation or replacement. The frontend dashboard contains the create form and list, and each owned interview has a details page. Authentication uses the existing `/api/auth` feature; no auth behavior is changed here.

## Scope and behavior

- Create an interview with a title, problem statement, duration and optional language and scheduling settings. The owner and candidate see the problem in the live workspace after start.
- Copy the link or send it via Brevo from the confirmation dialog. Emailing does not admit a candidate. Whoever redeems the private link first occupies the single candidate slot.
- Filter and page through interviews created by the authenticated interviewer and open one of their details.
- Cancel a Not Started interview. Its status becomes `CANCELLED` and the invitation hash is replaced, revoking the issued link; the candidate admission endpoint and Socket.IO reject cancelled records.
- Creation returns a candidate link once. The owner can copy or email it again in the same tab while it remains valid. If lost or expired, confirm replacement in details to invalidate the previous link and copy or email a fresh one. Admitted candidates cannot be replaced. The invitation secret is cryptographically random, persisted only as a SHA-256 hash, and is not returned by list/detail endpoints.
- Candidate joining, room collaboration, editing, replay, private notes, and interview status progression are outside this feature.

## Acceptance

- Only a valid JWT can create, list, read, or cancel interviews.
- Ownership comes from the JWT subject and every item query is owner-scoped.
- Invalid input is rejected before persistence.
- API DTOs never include the invitation token hash.
- The dashboard handles loading, empty, error, create success, and cancellation states. Owners can delete a non-live interview from the dashboard after confirmation. This revokes unused invitations and preserves saved sessions.

The Live and Ended filters read stored status. Owners can [start and end interviews](../live-collaboration/design.md). Recording remains future work. The UI shows replay as unavailable until recordings exist.
