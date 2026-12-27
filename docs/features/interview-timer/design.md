# Timer integration

## Socket contract

Use the existing authorized room socket. The server derives the interview and role from the verified session. There is no client timer command or separate timer endpoint.

| Event | Direction | Behavior |
| --- | --- | --- |
| `room:joined`, `interview:started` | Server to participant | A live snapshot opens the workspace. Waiting rooms receive no timer. |
| `timer:sync` | Server to participant | Sends `{ deadline, serverNow, phase, readOnly }` on live join, reconnect, workspace publication, document sync, freeze changes and the Engine.IO heartbeat (about 25 seconds). A denied edit can also trigger a correction. |
| `doc:sync` | Participant request and server acknowledgement | The state vector requests a document update. A successful response includes `readOnly`, including during finalization. |
| `doc:ending` | Server to participant | A freeze blocks editing immediately. Restoration requires explicit server permission. |
| `interview:ended` | Server to room | Signals completed termination before disconnection. |

Times are epoch milliseconds. A missing deadline or unavailable server time is represented by `null`. Phases are `running`, `uncertain`, `unavailable`, `expired` and `finalizing`. Only `running` with `readOnly: false` permits editing. The persistent interview may still be live during any of these phases.

## Countdown component

In the shared live workspace, render `<InterviewCountdown sample={timer} />` from `frontend/src/features/interview-timer/components/interview-countdown.tsx`. The existing `useRoom` listener records each sample with `receivedAt: performance.now()`. Reconnection opens a new authorized workspace with a fresh sample from the original deadline.

Only the countdown calls `useInterviewTimer`. It subtracts server time and monotonic elapsed time from the deadline, clamps at zero and rounds partial seconds up. The display uses MM:SS or HH:MM:SS. A local zero shows “Checking time” until the server confirms a phase. The editor receives permission changes independently of display ticks.

The status label announces transitions. The digits use a named timer with live announcements off. Amber “5 minutes or less” and rose “Final minute” labels provide text and color cues. Unavailable and finalizing states hide the estimate. Confirmed expiration displays 00:00.

If an optimistic Yjs change is rejected during a freeze, the editor warns the participant and reloads the authoritative copy. This discards the rejected local change and resets that binding's undo history. Ordinary clock corrections preserve the binding and undo history.
