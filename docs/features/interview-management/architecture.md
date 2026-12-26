# Interview management architecture

## Existing

Only the User model exists for interviewer identity; no interview persistence or API exists.

## Proposed

Add an `Interview` Mongoose model with `interviewerId` reference, title, scheduledAt (optional), status enum, invitation token hash/expiry/revocation, candidate display name/join state, timer state, timestamps, and private notes if notes ship as one-document MVP. Add an index `{ interviewerId: 1, createdAt: -1 }` and necessary unique/index fields only after defining query patterns.

Routes use auth middleware, controller validation, interview service authorization, then model access. The service derives owner ID exclusively from `req.authUserId`. Keep API controller thin. Socket room membership and candidate join are separate feature boundaries; creating an interview alone must not open a public room.

Tests: model validation, service owner isolation, API integration for 201/200/400/404 and transitions. Deployment: deploy schema/API together, then dashboard; verify production persistence and owner isolation.
