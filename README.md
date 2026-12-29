# Live Interview Room

Run a timed coding interview in two browser windows. The interviewer signs in, creates a question and shares a single-use link. The candidate joins by name without an account. Both edit the same code. Only the interviewer can manage the session, write timestamped private notes and replay the finished interview.

The dashboard supports title search, date and status filters, scheduling and invitation replacement before start. The live room supports language changes, undo/redo, reconnects and automatic ending. Replay supports seeking, pause and playback at 1×, 2× or 4×.

## Local setup in about 10 minutes

Use Node.js 24, npm, an Atlas development database and two terminals. The commands use a POSIX shell and start in the repository root. For a complete sign-in test, have **one** of the following.

- A Brevo API key and verified sender, or SMTP credentials for verification email.
- A Google web client ID with `http://localhost:3000` as an authorized JavaScript origin.

Without either provider you can start both servers and test health. Creating a new verified interviewer requires a working sign-in method. The estimate excludes provider provisioning.

### 1. Prepare Atlas

Allow your current IP in the Atlas project's network access list. Use a database user who can read, write and create indexes in the development database. Obtain the Node.js driver URI from Atlas, include the database name and percent-encode special characters in credentials. Keep it only in `backend/.env`. Never point automated tests at Atlas.

Mongoose connects before the API listens. On a fresh database, check the collection indexes after startup. In Atlas Data Explorer, select each collection and open **Indexes**. Confirm unique `interviews.invitationTokenHash`, unique sparse `interviews.guestHash` and unique `private_notes.interviewId` are ready. If automatic index creation is disabled, have the database administrator provision the [declared indexes](DECISIONS.md#mongodb-collections-and-indexes).

### 2. Start the backend

In terminal one, install the locked dependencies. Copy the example only on a fresh setup.

```sh
cd backend
npm ci
test -f .env || cp .env.example .env
```

Edit `backend/.env` locally. **Add `MONGODB_URI`** even if the example omits it. Replace every placeholder below. Generate separate independent values for the two secrets, each at least 32 bytes. The example uses Brevo. For Google-only testing, omit the email settings and set the two Google variables in the environment reference.

```dotenv
MONGODB_URI=<Atlas development URI including database name>
JWT_SECRET=<random signing secret>
OTP_SECRET=<different random OTP secret>
JWT_EXPIRES_IN=1h
EMAIL_PROVIDER=brevo
BREVO_API_KEY=<Brevo API key>
BREVO_SENDER_EMAIL=<verified sender address>
```

```sh
npm run dev
```

Wait for MongoDB to connect. Open [API health](http://localhost:5000/api/health) and look for `success: true`. The API defaults to port 5000.

### 3. Start the frontend

In terminal two, from the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The default API origin works without a frontend env file. For Google login, set the same web client ID on both sides as described below and restart both processes.

### 4. Try one interview

1. [Register](http://localhost:3000/register), verify the emailed OTP and [sign in](http://localhost:3000/login), or use Google.
2. On the [dashboard](http://localhost:3000/dashboard), create an interview. Copy the invitation and open it in a private window. Using the owner's signed-in browser can route you back to interview details.
3. Enter a candidate name. Start from the owner window. Edit several lines on each side and add a private note as the owner.
4. End the interview. Open **View replay** and seek to a change.

## Environment reference

Keep server credentials out of `NEXT_PUBLIC_*`. Only the last two application variables belong in `frontend/.env.local`. Restart after edits and rebuild for changed public values in a production build.

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Atlas connection, including the development database |
| `PORT`, `CLIENT_URL` | API port and exact frontend origin for CORS, Socket.IO and links. Defaults are `5000` and `http://localhost:3000` |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Sign interviewer access tokens and set a positive lifetime such as `1h` |
| `OTP_SECRET` | HMAC key for verification codes |
| `EMAIL_PROVIDER` | OTP delivery via `smtp` (code default) or `brevo` |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Brevo HTTPS authentication and sender. Invitation email always uses Brevo, even with SMTP for OTPs |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP server, numeric port and immediate TLS flag. Use your provider's settings |
| `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | SMTP login, password and sender for OTPs |
| `GOOGLE_CLIENT_ID` | Optional expected audience for Google ID tokens |
| `NEXT_PUBLIC_API_URL` | API origin without `/api`. Defaults to `http://localhost:5000` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Optional public Google web client ID matching the backend |

## Stack and repository

- `backend/src/modules/` contains feature routes, controllers, services and models. Express 5, TypeScript, Mongoose, Zod and Socket.IO run in one Node process. Shared infrastructure lives in `backend/src/shared/`.
- `frontend/src/app/` contains Next.js 16 App Router pages. React, TypeScript and Tailwind features live in `frontend/src/features/`, with reusable code in `frontend/src/shared/`. Monaco connects to Yjs through y-monaco.
- `backend/test/` and `frontend/test/` contain automated checks. See [engineering decisions](DECISIONS.md) for current contracts and [development log](STUCK_LOG.md) for debugging history. Some plans under `docs/features/` predate the implemented replay.

## Tests and builds

Run these from the repository root. Stop the frontend dev server before building in the same directory.

```sh
(cd backend && npm test && npm run typecheck && npm run build)
(cd frontend && node --test test/*.test.mjs && npm run lint && npx tsc --noEmit && npm run build)
```

Backend database suites skip without `TEST_MONGO_PORT`. For integration tests, start a **disposable, unauthenticated loopback MongoDB** and use its port. Tests create and drop temporary databases. Browser tests also need both builds, externally available `playwright-core` resolvable from the frontend and a Chrome or Chromium executable. The browser harness starts its own servers. Use local test configuration only.

```sh
export TEST_MONGO_PORT=27941
(cd backend && npm test)
CHROMIUM_PATH=/path/to/chromium node frontend/test/session.browser.mjs
```

For compiled startup, run `npm start` in each package after building. There is no root package script, backend lint script or frontend npm test script.

## Troubleshooting

- **API never listens.** Check the database user, Atlas IP access and URI database name. Startup stops after three failed connections.
- **Email missing.** Verify the selected provider and sender. If registration succeeded, use resend on the verification page. Codes expire in ten minutes. Invitation email has a one-minute cooldown. Copying a link needs no email provider.
- **CORS or room connection errors.** Match `CLIENT_URL` to the browser origin, including the port. Point `NEXT_PUBLIC_API_URL` at the backend origin. Use the original guest tab to reconnect.
- **Editor read-only.** Wait for synchronization and a reliable database clock. After a sync failure, copy unsent text before reopening the editor.
