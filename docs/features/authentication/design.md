# Authentication design

## Existing behavior

`User` has normalized unique email, optional `passwordHash` (`select: false`), `emailVerified`, and `authProviders`. OTPs are stored separately as HMAC-SHA256 hashes with expiry and attempt limits. Login normalizes email, selects `passwordHash`, checks bcrypt, requires verified email, and signs an access JWT. `GET /api/auth/me` returns ID, name, email, and verification state.

## Proposed frontend

- `/register`: name, email, password, pending/submitting/error states.
- `/verify-email`: six-digit code entry with resend cooldown and clear expired/locked feedback.
- `/login`: email/password; link to verification and registration.
- Protected app shell: load `/api/auth/me`; if access token is missing/invalid, return to login.
- Email and Google login store the interviewer JWT in localStorage under `interview.accessToken` so tabs on the same origin share the session. JavaScript can read this token. Keep JWT lifetimes bounded and keep credentials out of logs and URLs. OTP state and room-specific guest credentials use sessionStorage.
- Protected pages restore profiles via `/api/auth/me`. A failed guest request alone never clears interviewer credentials. Sign-out removes the browser token and updates open protected tabs. It does not revoke copies of a stateless JWT before expiry.

## API contract

Current auth endpoints as listed in `feature.md`. Frontend must treat 400 as validation, 401 as missing/invalid credentials or token, 403 as unverified account, 409 as duplicate/already verified, 429 as cooldown/attempt limit, and 503 as email delivery failure where applicable. Do not show internal provider or database errors.

## Email provider decision

The current service uses SMTP/Nodemailer. For Render Free, change to a thin provider adapter using Brevo's HTTPS transactional email endpoint and environment-held API key. Keep OTP service/provider separation; no email value is returned by public endpoints. Verify sender/domain and daily quota before deployment.

## Google sign-in

Login and registration share the Google Identity Services button. The browser sends only Google's ID token to `POST /api/auth/google`. The backend validates the token signature and audience using `GOOGLE_CLIENT_ID`, then trusts only verified claims from the verified token. A matching verified email links `googleId` and adds `google` to `authProviders`. New Google users are created with no password hash and `emailVerified: true`. Invalid tokens return 401, unverified email claims return 403, and missing backend configuration returns 503. No Google client secret is used by this ID-token flow.

Configure a Google OAuth Web application client. Add the local and deployed frontend origins to authorized JavaScript origins. Set the same client ID as backend `GOOGLE_CLIENT_ID` and frontend `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. Never configure a client secret in the browser.
