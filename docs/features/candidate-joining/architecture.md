# Candidate joining architecture

## Existing

No candidate join functionality exists. Interviewer JWT middleware already exists for protected REST routes.

## Proposed

Generate a cryptographically random invitation token with sufficient entropy; store only its cryptographic hash, expiration, and revocation state on Interview. On join, hash the submitted token and compare through a database lookup, validate interview state, save the display name, and issue a short-lived scoped guest token. Guest token claims include subject kind `candidate`, interview ID, and expiry; verify with a separate purpose/key or explicit issuer/audience and never interpret it as interviewer auth.

Candidate join service owns invite validation. Room membership is created only after server-side token validation. Test token rotation/revocation, expiry, display name validation, repeated joins, and authorization boundary. Deploy after interview management and verify the link in a separate browser profile.
