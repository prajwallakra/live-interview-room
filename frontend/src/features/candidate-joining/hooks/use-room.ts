import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { getAccessToken } from "@/features/authentication/services/auth-storage";
import { apiUrl } from "@/shared/services/api";
import { guestKey } from "../services/invitation.api";
import type { RoomSnapshot, RoomState } from "../types/room.types";

export function useRoom(id: string, guest: boolean, onAdmission?: (name: string) => void) {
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
      socket.on("room:joined", (room: RoomSnapshot) => {
        if (room.interviewId !== id || room.role !== (guest ? "candidate" : "interviewer")) return;
        setRoom({ state: "connected", room });
        if (room.candidateName) onAdmission?.(room.candidateName);
      });
      socket.on("room:admitted", ({ candidateName }: { candidateName: string }) =>
        onAdmission?.(candidateName),
      );
      const interrupted = () => {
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
  }, [id, guest, onAdmission]);
  return room;
}
