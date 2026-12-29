import type { ReactNode } from "react";
import type { Socket } from "socket.io-client";
import type {
  RoomSnapshot,
  WorkspaceState,
  SaveState,
} from "@/features/candidate-joining/types/room.types";
import { ProblemStatement } from "@/features/interview-management/components/problem-statement";
import { InterviewCountdown } from "@/features/interview-timer/components/interview-countdown";
import { permitsEditing, type TimerSample } from "@/features/interview-timer/types/timer.types";
import { LocalEditor } from "./local-editor";

type Props = {
  live: Extract<RoomSnapshot, { status: "LIVE" }>;
  socket: Socket;
  state: WorkspaceState | undefined;
  controls?: ReactNode;
  timer: TimerSample | undefined;
  save: SaveState | undefined;
};

export function Workspace({ live, socket, state, controls, save, timer }: Props) {
  const owner = live.role === "interviewer";
  return (
    <section aria-label="Live interview workspace" className={owner ? "contents" : "grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(300px,30%)_minmax(0,1fr)]"}>
      <div className="col-span-full grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_auto_auto] xl:gap-8">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <span className="flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              <span className="size-2 rounded-full bg-emerald-600" /> Live
            </span>
            <span>Connected as {live.role}.</span>
            <span>{live.durationMinutes} min</span>
          </div>
          <h1 className="wrap-anywhere">{live.title}</h1>
        </div>
        <ul aria-label="Participants" aria-live="polite"
          className="flex min-w-0 flex-wrap gap-x-6 sm:col-span-full sm:row-start-2 xl:col-span-1 xl:row-start-auto gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          {(["interviewer", "candidate"] as const).map((role) => {
            const online = state?.[role];
            return (
              <li key={role} className="flex items-center min-w-0 gap-3">
                <div className="min-w-0 font-semibold">
                  {role === "interviewer" ? "Interviewer" : "Candidate"}
                  {live.role === role && " (you)"}
                  {role === "candidate" && live.candidateName && (
                    <p className="max-w-52 font-normal wrap-anywhere text-slate-500">{live.candidateName}</p>
                  )}
                </div>
                <span
                  className={
                    "flex shrink-0 items-center gap-2 text-xs font-medium " +
                    (online ? "text-emerald-700" : "text-slate-500")
                  }
                >
                  <span className="size-2 rounded-full bg-current" />
                  {online === undefined ? "Checking…" : online ? "Connected" : "Disconnected"}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <InterviewCountdown sample={timer} />
          {owner && controls}
        </div>
      </div>
      <ProblemStatement text={live.problemStatement} live />
      <div className="min-w-0">
        <LocalEditor
          socket={socket}
          language={state?.language ?? live.programmingLanguage}
          canChangeLanguage={owner}
          readOnly={!permitsEditing(timer)}
          save={save}
        />
      </div>
    </section>
  );
}
