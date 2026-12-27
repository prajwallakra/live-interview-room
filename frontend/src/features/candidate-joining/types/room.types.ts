export type RoomSnapshot = {
  interviewId: string;
  role: "candidate" | "interviewer";
  title: string;
  candidateName: string | null;
  durationMinutes: number;
  status: "NOT_STARTED";
  connectionState: "connected";
};
export type RoomState =
  | { state: "connecting" | "reconnecting" }
  | { state: "unavailable"; message: string }
  | { state: "connected"; room: RoomSnapshot };
