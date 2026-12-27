"use client";
import { useRoom } from "../hooks/use-room";
import { WaitingRoom } from "./waiting-room";

export function Room({
  id,
  guest = false,
  onAdmission,
}: {
  id: string;
  guest?: boolean;
  onAdmission?: (name: string) => void;
}) {
  const room = useRoom(id, guest, onAdmission);
  if (guest) return <WaitingRoom room={room} />;
  return (
    <p className="mt-5 rounded-xl bg-slate-50 p-3 text-sm font-medium text-slate-700" role="status">
      {room.state === "connected"
        ? "Connected as interviewer."
        : room.state === "unavailable"
          ? room.message
          : room.state === "connecting"
            ? "Connecting…"
            : "Reconnecting…"}
    </p>
  );
}
