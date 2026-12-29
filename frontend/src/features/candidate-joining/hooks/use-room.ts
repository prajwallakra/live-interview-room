import { useEffect, useState } from "react";
import type { TimerSync } from "@/features/interview-timer/types/timer.types";
import { io } from "socket.io-client";
import { getAccessToken } from "@/features/authentication/services/auth-storage";
import { apiUrl } from "@/shared/services/api";
import { guestKey } from "../services/invitation.api";
import type {
  RoomSnapshot,
  RoomState,
  LifecycleListener,
  WorkspaceState,
  SaveState,
} from "../types/room.types";

export function useRoom(
  id: string,
  guest: boolean,
  onAdmission?: (name: string | null) => void,
  onLifecycle?: LifecycleListener,
) {
  const [room, setRoom] = useState<RoomState>({ state: "connecting" });
  useEffect(() => {
    let active = true;
    const unavailable = (message: string) => setRoom({ state: "unavailable", message });
    function connect() {
      let token;
      try {
        token = guest ? sessionStorage.getItem(guestKey(id)) : getAccessToken();
      } catch {
        unavailable("Allow browser storage and retry in the original tab.");
        return;
      }
      if (!token) {
        unavailable("Session missing. Return to the tab where you joined or contact the interviewer.");
        return;
      }
      const socket = io(apiUrl, {
        auth: { interviewId: id, ...(guest ? { guestToken: token } : { accessToken: token }) },
      });
      let ended = false;
      function snapshot(room: RoomSnapshot) {
        if (ended) return;
        if (room.interviewId !== id || room.role !== (guest ? "candidate" : "interviewer")) return;
        setRoom({ state: "connected", socket, room });
        if (room.candidateName) onAdmission?.(room.candidateName);
        if (room.status === "LIVE") onLifecycle?.("LIVE", room.startedAt, room.problemStatement);
      }
      socket.on("timer:sync", (sync: TimerSync) => {
        if (ended || !active || !socket.connected) return;
        const timer = { ...sync, receivedAt: performance.now() };
        setRoom((current) =>
          current.state === "connected" && current.socket === socket && current.room.status === "LIVE"
            ? { ...current, timer }
            : current,
        );
      });
      socket.on("doc:save", (save: SaveState) => {
        if (ended) return;
        setRoom((current) =>
          current.state === "connected" && current.socket === socket && current.room.status === "LIVE"
            ? { ...current, save }
            : current,
        );
      });
      socket.on("workspace:state", (workspace: WorkspaceState) => {
        if (ended) return;
        setRoom((current) =>
          current.state === "connected" && current.socket === socket && current.room.status === "LIVE"
            ? { ...current, workspace }
            : current,
        );
      });
      socket.on("room:joined", snapshot);
      socket.on("interview:started", snapshot);
      socket.on(
        "interview:ended",
        ({ interviewId, endedAt }: { interviewId: string; endedAt: string }) => {
          if (interviewId !== id) return;
          ended = true;
          setRoom({ state: "ended" });
          onLifecycle?.("ENDED", endedAt);
        },
      );
      socket.on("room:admitted", ({ candidateName }: { candidateName: string | null }) =>
        onAdmission?.(candidateName),
      );
      const interrupted = () => {
        if (ended) return;
        if (socket.active) setRoom({ state: "reconnecting" });
        else
          unavailable(
            "Room unavailable or session expired. Retry in this tab or contact the interviewer.",
          );
      };
      socket.on("connect_error", interrupted);
      socket.on("disconnect", interrupted);
      return socket;
    }
    let socket: ReturnType<typeof connect>;
    queueMicrotask(() => {
      if (active) socket = connect();
    });
    return () => {
      active = false;
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [id, guest, onAdmission, onLifecycle]);
  return room;
}
