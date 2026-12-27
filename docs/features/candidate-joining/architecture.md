# Candidate admission and room access

The interview document holds two fixed identities, its owner and a single candidate slot. A MongoDB findOneAndUpdate matches the invitation digest, scheduled status, absent consumedAt and future expiry using database time. The update records the name, consumption time, guest digest and expiry together. Neither disconnects nor expiry release the slot.

The invitation and guest credentials are independent random 32-byte values. MongoDB stores SHA-256 digests only. The guest value is valid only for the matching interview and cannot authenticate interviewer requests. Avoid logging invitation paths, request bodies or handshake credentials.

Each socket authenticates independently. The server derives role from a verified owner JWT or matching active guest credential. Socket counts never determine capacity. Expiry disconnects the socket. Cancellation revokes both credentials for this room and disconnects local sockets. Run one Socket.IO instance until a shared adapter handles cross-instance disconnects.

Run `TEST_MONGO_PORT=27017 npm test` from backend with a disposable local MongoDB on that port. The integration suite uses a fresh random database and drops it afterward. Without the variable, the database and Socket.IO integration test is skipped.
