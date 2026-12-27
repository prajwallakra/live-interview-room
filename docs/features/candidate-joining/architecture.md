# Candidate admission and room access

The interview document holds two fixed identities, its owner and a single candidate slot. A MongoDB findOneAndUpdate matches the invitation digest, scheduled status, absent consumedAt and future expiry using database time. The update records the name, consumption time, guest digest and expiry together. Neither disconnects nor expiry release the slot.

The invitation and guest credentials are independent random 32-byte values. MongoDB stores SHA-256 digests only. The guest value is valid only for the matching interview and cannot authenticate interviewer requests. Avoid logging invitation paths, request bodies or handshake credentials.

Each socket authenticates independently. The server derives role from a verified owner JWT or matching active guest credential. Socket counts never determine capacity. Expiry disconnects the socket. Cancellation revokes both credentials for this room and disconnects local sockets. Run one Socket.IO instance until a shared adapter handles cross-instance disconnects.

Run `TEST_MONGO_PORT=27017 npm test` from backend with a disposable local MongoDB on that port. The integration suite uses a fresh random database and drops it afterward. Without the variable, the database and Socket.IO integration test is skipped.

## Recovery and room data

A sparse unique index on guestHash prevents two interviews from sharing an active credential. Ensure this index is present when automatic index creation is disabled. Guest credentials belong in request bodies and Socket.IO auth over TLS, never in URLs or logs. Interviewer JWT storage is independent.

The initial reservation still uses one atomic update. Recovery matches both digests on the same scheduled or live interview, requires a consumption timestamp, excludes its verified owner and checks both expiry dates against database time. It returns only the existing interview ID and expiry. No credential, name or timestamp is written. A recovered guest subsequently connects using the ordinary room authorization checks.

The waiting snapshot exposes only title, candidate name and duration from the authorized interview and explicitly adds the room ID, participant role, waiting status and connection state. The problem statement is available to guests only in a live snapshot. The candidate UI never requests that API.

The browser regression suite drops a successful admission response, verifies that a separate tab cannot reuse the link and reloads the original tab to check recovery. It also covers blocked session storage. Run frontend/test/session.browser.mjs after both builds with TEST_MONGO_PORT, playwright-core and a local Chromium executable available.
