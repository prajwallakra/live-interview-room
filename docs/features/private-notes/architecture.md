# Private notes architecture

## Existing

No note fields or note collection exist.

## Proposed

For the MVP, store a bounded `privateNotes` string and `notesUpdatedAt` on Interview to avoid an unnecessary collection. Protect both routes with interviewer JWT and owner checks. Select only fields needed by the interviewer response; candidate interview DTO must omit notes by construction. If later requirements need note history, introduce a separate access-controlled model.

Test owner access, candidate denial, length validation, and serialization of candidate DTOs. Deploy with interview management; test persisted reload and inspect candidate response shape.
