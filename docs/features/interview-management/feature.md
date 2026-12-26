# Interview management feature

## Current implementation

No Interview model, management routes/controllers/services, or frontend interview page exists. Existing User auth is the dependency.

## Proposed MVP

An authenticated interviewer creates, lists, opens, edits, and cancels their own interview. Creation produces a candidate invitation URL. The interviewer can see waiting/joined/in-progress/completed state and access the room.

## Acceptance

- Owner can create and list interviews and see durable data after reload.
- Invite link is generated without exposing another user's interview.
- Non-owner cannot read, edit, cancel, or create an invite for the record.
- Status is changed through validated server transitions.
- Dashboard has loading, empty, error, and success states.
