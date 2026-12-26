# Authentication feature

## Existing implementation

Backend auth is present in the working tree: registration with Zod validation and bcrypt, OTP storage/verification/resend, email verification, SMTP delivery through Nodemailer, login with bcrypt and an HS256 JWT, JWT middleware, and `GET /api/auth/me`. Existing unit tests cover service behavior and JWT middleware. The user reports successful login testing through Postman. No auth frontend pages or route-level integration tests are present. The current working auth changes are not all committed.

Existing routes: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/verify-otp`, `POST /api/auth/resend-otp`, `GET /api/auth/me`.

Google sign-in is also implemented in the working tree through `POST /api/auth/google`. The browser uses Google Identity Services to obtain an ID token. The backend verifies it with Google's `google-auth-library` against `GOOGLE_CLIENT_ID`, requires Google's `email_verified` claim, links an existing verified email account, and issues the same access JWT and safe user DTO as password login.

## Target user flow

1. Interviewer registers with name, email, and password.
2. System creates an unverified local account and sends an email verification code.
3. Interviewer verifies email, then logs in.
4. Browser calls protected APIs with `Authorization: Bearer <accessToken>`.
5. Candidate does not use this account flow; candidate invite credentials are documented in Candidate Joining.

## MVP acceptance

- Frontend register, verify, login, and signed-in shell states work against the real API.
- Invalid credentials remain generic; unverified accounts cannot obtain a token.
- Safe responses omit hashes, OTPs, and secrets.
- Deployed email delivery works via HTTPS API on Render Free; local SMTP is not used as a production assumption.
- Tests cover API contracts in addition to current service tests.
