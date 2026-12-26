# Candidate joining feature

## Current implementation

Candidates are not represented in the backend yet. There is no invite model, invite endpoint, candidate page, guest credential, or waiting room.

## Proposed MVP

Interviewer shares an invitation URL. Candidate opens it without an account, enters a display name, receives a scoped guest session, and waits until the interviewer starts/admits them. Invalid, revoked, expired, or already-closed invitations show a safe explanation.

## Acceptance

- Candidate can join in a private browser with no interviewer login.
- Invite cannot be guessed from sequential interview IDs.
- Guest session grants access only to its one interview and expires/revokes correctly.
- Candidate display name is validated and escaped in UI.
- Interviewer sees waiting/joined status and candidate can see interviewer presence.
