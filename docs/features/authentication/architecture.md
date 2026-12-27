# Authentication architecture

## Current

Express auth controller → auth/OTP/email services → Mongoose User/Otp models. HS256 JWT uses `sub` as the Mongo ObjectId and is checked by auth middleware. The actual User and OTP schemas are already in place. The backend currently mounts all auth routes through `auth.routes.ts`.

## Proposed integration

Next auth pages call the existing REST API over HTTPS. An API client centralizes `NEXT_PUBLIC_API_URL`, bearer header attachment, and response/error parsing. Backend remains authoritative for validation, email verification, password hashing, JWT issue/verification, and ownership identity. Do not add frontend-side authorization claims as a security boundary.

### Config names

Existing backend: `MONGODB_URI`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_URL`, `GOOGLE_CLIENT_ID`, and SMTP settings. Proposed hosted email settings: `BREVO_API_KEY`, verified sender address/name. Frontend: `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. The frontend ID is public configuration. Secret values belong only in local ignored env files or host secret settings.

### Tests and controls

Keep current service and middleware unit tests; add route integration tests using a test database or controlled model mocks for status codes and response shape. Add browser smoke flow for registration, verification, login, `/me`, and invalid-token redirect. Rate-limit public auth endpoints before wider exposure; that is proposed hardening, not current implementation.

### Browser regression test

Build both projects first. With a local disposable MongoDB, Chromium and playwright-core available to Node, run `TEST_MONGO_PORT=27017 CHROMIUM_PATH=/path/to/chromium node frontend/test/session.browser.mjs` from the repository root. Use a local HTTP API origin for the frontend build. The test routes requests to ephemeral loopback servers and uses a fresh random database. It exercises login, cross-tab restoration and logout, owner and candidate navigation, refresh, service failures and expiry.
