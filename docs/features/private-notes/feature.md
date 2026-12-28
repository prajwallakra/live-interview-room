# Feature 6 — Timestamped private notes

**Complete locally through timeline Milestone 6.** Production approval, Atlas verification and deployed smoke tests are pending.

## Owner workflow

The authenticated owner opens interview details. During a live interview, **Private notes** sits below **Problem statement** in the left column. Monaco stays on the right. On narrow screens the editor follows the notes. Candidates have no notes panel or notes requests.

1. Write plain text and select **Add note**. Creation is explicit. Entries appear in server creation order, earliest first. The scrollable list moves to the newest entry when the count changes.
2. Select **Edit** on one or more entries. Each has an independent draft and save status. Wait for **Saved** before leaving. Clearing the text keeps the entry. **Delete** requires confirmation.
3. If a comparison is needed, review the latest saved text. Keep the draft or explicitly discard it. Other entries remain editable.
4. Ending the interview keeps pending edits mounted. The owner can return to the same details page to read, add, edit or delete entries. Scheduled, cancelled, missing and soft-deleted interviews are ineligible.

| Capture | Badge | Meaning |
| --- | --- | --- |
| Live | `28:42 remaining` | Time left when the server accepted creation. Uses the shared countdown formatter, including hours when needed. |
| Ended | After interview | Created after the interview ended, including an early manual end. |
| Legacy | Timestamp unavailable | Previously saved single note with no recorded timer sample. |

Edits preserve the original badge. Notes are excluded from candidate APIs, room events, shared code, snapshots and replay. See [draft recovery](design.md) and [storage, migration and API](architecture.md).

## Local regression

Run from clean project copies without production configuration. Set `TEST_MONGO_PORT` to a disposable loopback MongoDB port for both backend and browser suites. Build both projects before browser testing. The browser suite needs external `playwright-core` and a compatible Chromium executable via `CHROMIUM_PATH`.

| Directory | Command | Final result |
| --- | --- | --- |
| `backend` | `npm test` | 127 passed, including JWT, OTP, interview management, admission, collaboration, automatic expiration, recovery and notes |
| `frontend` | `node test/private-notes.test.mjs` and `node test/timer.test.mjs` | 23 notes and 4 timer tests passed |
| `frontend` | `node test/session.browser.mjs` | 27 passed, including separate owner and candidate contexts, desktop and mobile layout, Monaco, reconnect, conflicts, deletion and access revocation |
| `backend` | `npm run typecheck` and `npm run build` | Passed |
| `frontend` | `npm run lint`, `node_modules/.bin/tsc --noEmit` and `npm run build` | Passed |

No skips or failures. Chromium uses local email capture and controlled failure fixtures. Mixed legacy badge rendering uses a fixture. Backend tests exercise actual legacy documents and clock recovery against disposable MongoDB. These results do not verify Atlas, deployed services or external email delivery.

## Release checks

- [ ] Confirm [the production index](architecture.md#production-index-gate) is **UNIQUE and READY** before writes. No new environment variables or dependencies are required.
- [ ] Coordinate the API and timeline client release. Old clients cannot safely write this format. Ask active users to finish saves before refreshing. Avoid rolling back to a single-note writer against converted timelines.
- [ ] Verify the configured frontend origin can use GET, POST, PUT and DELETE with Authorization, Content-Type, If-Match and If-None-Match. Check that a clock-unavailable response exposes Retry-After. Exclude private bodies and credentials from proxy, application and tracing logs.

### Production smoke test after approval

Use a designated synthetic interview and test accounts only. Record results without note text, credentials or invitation links. The following application checks include writes and are separate from the read-only index check.

- [ ] **Owner** — Sign in, create an interview, admit a guest and start. Verify the panel is below the problem, the editor remains usable and initial GET returns 200 with private, no-store caching.
- [ ] **Isolation** — In a separate candidate context verify no panel or notes traffic. A guest-only API request should return 401. A different authenticated interviewer should receive 404. Neither should receive entries or versions.
- [ ] **Capture** — Add two synthetic observations several seconds apart. Compare each badge with the synchronized countdown near server acceptance, allowing for request latency and rounding. Verify the earlier entry stays first and badges stay fixed.
- [ ] **Autosave** — Edit both entries, wait for Saved and reload. Check both texts and original timestamps. Check the stacked layout at phone width.
- [ ] **Conflict** — Open the same entry in two owner tabs. Save in A, then edit the stale copy in B. Confirm 412, preserved local text, comparison and explicit resolution. An unrelated draft must survive.
- [ ] **Deletion** — Confirm an individual deletion while an edit is pending. Reload both tabs. Verify that the other entry remains and a stale save cannot restore the deleted one.
- [ ] **Ended interview** — End with an edit pending. Verify both participants see termination, the owner can reload the saved change and a new entry shows After interview. Verify the candidate still has no notes access.
