# Candidate joining design

- Opening `/join/[token]` calls `POST /api/invites/resolve` with a token in the request body. Both invitation endpoints accept an optional Bearer JWT and reject invalid credentials. Resolution never consumes the invitation.
- A verified owner goes directly to `/interviews/[id]` while the invitation remains valid, including after candidate admission. Other visitors see a name form only for unused invitations. Expired and cancelled links return 410.
- The candidate enters a name of 1–80 trimmed characters. The atomic reservation also excludes the verified owner. The server cannot identify an owner visiting anonymously.
- `POST /api/invites/join` accepts JSON with `token` and `displayName`. It returns 201 with `data.interviewId`, `data.guestToken` and `data.expiresAt`. Invalid input returns 400. Unavailable invitations return 410.
- The browser stores the room credential in sessionStorage and replaces the invitation URL with `/room/[id]`. Refreshing uses the stored credential.
- Socket.IO handshake auth accepts `interviewId` with either `guestToken` or the owner's `accessToken`. The server emits `room:joined` with the room ID and role after authorization. Interview details connect the owner.
- This provides room connection status only. Presence, editing and host controls are outside this feature.
