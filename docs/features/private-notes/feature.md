# Private notes feature

## Current implementation

No interview notes model, API, controller, or UI exists.

## Proposed MVP

Interviewer records private notes associated with an interview. Notes persist across reloads and are never sent to a candidate or shared through collaboration/replay events.

## Acceptance

- Only the owning interviewer can read or change notes.
- Candidate credentials and room broadcasts cannot expose notes.
- Notes persist after reload and have clear save/error feedback.
- Tests prove owner-only access and candidate denial.
