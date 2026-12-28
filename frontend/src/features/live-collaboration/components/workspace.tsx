import type { ReactNode } from "react";
import type { Socket } from "socket.io-client";
import type {
  RoomSnapshot,
  WorkspaceState,
  SaveState,
} from "@/features/candidate-joining/types/room.types";
import { Icon } from "@/shared/components/icon";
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
    <section aria-label="Live interview workspace" className={owner ? "contents" : undefined}>
      <div className="col-span-full mb-2 flex flex-wrap items-center justify-between gap-4">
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
        <div className="flex flex-wrap items-center gap-3">
          <InterviewCountdown sample={timer} />
          {owner && controls}
        </div>
      </div>
      {/* Owner cards share the parent grid with the independently mounted notes panel. */}
      <div className={owner ? "contents" : "mt-6 grid items-start gap-5 lg:grid-cols-[minmax(260px,0.9fr)_minmax(0,2fr)]"}>
        <aside className="grid min-w-0 gap-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-xs font-semibold tracking-widest text-slate-500 uppercase">
              Participants
            </h2>
            <ul aria-live="polite" className="grid gap-3 text-sm">
              {(["interviewer", "candidate"] as const).map((role) => {
                const online = state?.[role];
                return (
                  <li key={role} className="flex items-center justify-between gap-2">
                    <div className="min-w-0 font-semibold">
                      {role === "interviewer" ? "Interviewer" : "Candidate"}
                      {live.role === role && " (you)"}
                      {role === "candidate" && live.candidateName && (
                        <p className="font-normal wrap-anywhere text-slate-500">{live.candidateName}</p>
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
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 font-semibold">
              <Icon name="code" />
              Problem statement
            </h2>
            <p className="mt-4 max-h-[40vh] overflow-auto whitespace-pre-wrap leading-7 wrap-anywhere text-slate-700 lg:max-h-[50vh]">
              {live.problemStatement || "No problem statement was saved for this interview."}
            </p>
          </section>
        </aside>
        <div className={owner ? "order-last min-w-0 lg:col-start-2 lg:row-start-2 lg:row-span-2" : "min-w-0"}>
          <LocalEditor
            socket={socket}
            language={state?.language ?? live.programmingLanguage}
            canChangeLanguage={owner}
            readOnly={!permitsEditing(timer)}
            save={save}
          />
        </div>
      </div>
    </section>
  );
}
