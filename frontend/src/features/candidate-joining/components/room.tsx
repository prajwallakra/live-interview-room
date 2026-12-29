"use client";

import type { ReactNode } from "react";
import { Workspace } from "@/features/live-collaboration/components/workspace";
import { useRoom } from "../hooks/use-room";
import { Brand } from "@/shared/components/brand";
import type { LifecycleListener } from "../types/room.types";
import { WaitingRoom } from "./waiting-room";

export function Room({
  id,
  guest = false,
  onAdmission,
  onLifecycle,
  controls,
}: {
  id: string;
  guest?: boolean;
  controls?: ReactNode;
  onLifecycle?: LifecycleListener;
  onAdmission?: (name: string | null) => void;
}) {
  const room = useRoom(id, guest, onAdmission, onLifecycle);
  if (room.state === "ended")
    return guest ? (
      <main className="grid min-h-dvh place-items-center bg-slate-50 px-5">
        <section className="rounded-3xl border border-slate-200 bg-white p-9 shadow-sm">
          <Brand />
          <h1 className="mt-8">Interview ended</h1>
          <p className="lead">Thank you for your time. You can close this tab.</p>
        </section>
      </main>
    ) : null;
  if (room.state === "connected" && room.room.status === "LIVE") {
    const workspace = (
      <Workspace
        key={room.socket.id}
        live={room.room}
        socket={room.socket}
        state={room.workspace}
        save={room.save}
        timer={room.timer}
        controls={controls}
      />
    );
    if (!guest) return workspace;
    return (
      <main className="min-h-dvh bg-slate-50">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto max-w-[1920px] px-4 py-4 sm:px-8"><Brand /></div>
        </header>
        <div className="mx-auto max-w-[1920px] px-4 py-6 sm:px-8">{workspace}</div>
      </main>
    );
  }
  if (guest) return <WaitingRoom room={room} />;
  return (
    <div className="col-span-full mb-5 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm font-medium text-slate-600" role="status">
        {room.state === "connected"
          ? "Connected as interviewer."
          : room.state === "unavailable"
            ? room.message
            : room.state === "connecting"
              ? "Connecting to interview…"
              : "Connection lost. Reconnecting…"}
      </p>
      {room.state === "unavailable" && (
        <button className="text-link" onClick={() => window.location.reload()}>
          Retry
        </button>
      )}
      {controls}
    </div>
  );
}
