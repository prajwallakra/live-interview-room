"use client";

import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { getAccessToken } from "@/features/authentication/services/auth-storage";

import { apiUrl as api } from "@/shared/services/api";
import { guestKey } from "../services/invitation.api";

export function Room({ id, guest = false }: { id: string; guest?: boolean }) {
  const [status, setStatus] = useState("Connecting…");
  useEffect(() => {
    const token = guest ? sessionStorage.getItem(guestKey(id)) : getAccessToken();
    const socket = io(api, {
      auth: { interviewId: id, ...(guest ? { guestToken: token } : { accessToken: token }) },
    });
    socket.on("room:joined", () => setStatus(guest ? "You’re in the room. Wait for the interviewer." : "Connected as interviewer."));
    socket.on("connect_error", () => setStatus(socket.active ? "Reconnecting…" : "Room unavailable or session expired."));
    socket.on("disconnect", () => setStatus(socket.active ? "Reconnecting…" : "Room closed or session expired."));
    return () => { socket.removeAllListeners(); socket.disconnect(); };
  }, [guest, id]);
  return <p className="lead" role="status">{status}</p>;
}
