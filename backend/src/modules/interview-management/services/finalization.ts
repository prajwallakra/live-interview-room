import { mongo } from "mongoose";
import type { Server } from "socket.io";
import {
  endingState,
  openDocument,
  setEnding,
} from "../../live-collaboration/sockets/document.socket.js";
import { notifyLifecycle } from "../../candidate-joining/sockets/room.socket.js";
import { getInterview, InterviewConflictError, transitionInterview } from "./interview.service.js";

export class SaveFailed extends Error {}
export class EndUnconfirmed extends Error {}

export async function finalizeInterview(io: Server, owner: string, interviewId: string) {
  const id = interviewId.toLowerCase();
  // Verify ownership before freezing a shared session. The final database
  // transition checks owner, status and the successfully flushed revision again.
  const current = await getInterview(owner, id, "majority");
  // A timed-out write may have committed since the previous attempt.
  if (current.status === "ENDED" && endingState(io, id) === "unresolved") {
    await notifyLifecycle(io, current);
    return current;
  }
  if (current.status !== "LIVE") throw new InterviewConflictError("Only a live interview can be ended.");
  const session = await openDocument(io, id).catch(async () => {
    if ((await getInterview(owner, id)).status !== "LIVE")
      throw new InterviewConflictError("The interview has already ended.");
    throw new SaveFailed();
  });
  // openDocument shares one session. Claim it synchronously before awaiting any writes.
  if (session.ending === "saving") throw new InterviewConflictError("The interview is already ending.");
  const previous = session.ending;
  setEnding(io, id, "saving");
  let revision: number;
  try {
    revision = await session.writer.flush();
  } catch {
    setEnding(io, id, previous);
    throw new SaveFailed();
  }
  let ended;
  try {
    ended = await transitionInterview(owner, id, "end", revision);
  } catch (error) {
    // A conditional miss proves this attempt did not write. A transport error
    // does not, even when a subsequent read still reports LIVE.
    const latest = await getInterview(owner, id, "majority").catch(() => undefined);
    if (latest?.status !== "ENDED") {
      const rejected = error instanceof InterviewConflictError ||
        (error instanceof mongo.MongoError && error.hasErrorLabel("NoWritesPerformed"));
      if (rejected && latest?.status === "LIVE" && !previous) {
        setEnding(io, id, false);
        throw error;
      }
      setEnding(io, id, "unresolved");
      throw new EndUnconfirmed();
    }
    ended = latest;
  }
  await notifyLifecycle(io, ended);
  return ended;
}
