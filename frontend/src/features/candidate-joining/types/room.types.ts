import type { TimerSample } from "@/features/interview-timer/types/timer.types";
import type { Socket } from "socket.io-client";

export type RoomSnapshot = {
  interviewId: string;
  role: "candidate" | "interviewer";
  title: string;
  candidateName: string | null;
  durationMinutes: number;
  connectionState: "connected";
} & (
  | { status: "NOT_STARTED" }
  | { status: "LIVE"; startedAt: string; problemStatement: string; programmingLanguage: string }
);
export type LifecycleListener = (status: "LIVE" | "ENDED", at: string, problemStatement?: string) => void;
export type WorkspaceState = {
  language: string;
  interviewer: boolean;
  candidate: boolean;
};
export type SaveState = "pending" | "retrying" | "saved";
export type RoomState =
  | { state: "connecting" | "reconnecting" }
  | { state: "ended" }
  | { state: "unavailable"; message: string }
  | {
      state: "connected";
      socket: Socket;
      room: RoomSnapshot;
      workspace?: WorkspaceState;
      save?: SaveState;
      timer?: TimerSample;
    };
