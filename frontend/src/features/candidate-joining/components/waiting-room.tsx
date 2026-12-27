import { Brand } from "@/shared/components/brand";
import { Icon } from "@/shared/components/icon";
import type { RoomState } from "../types/room.types";
import { InvitationErrorView } from "./invitation-error";

export function WaitingRoom({ room }: { room: RoomState }) {
  const connected = room.state === "connected";
  return (
    <main className="min-h-dvh bg-slate-50">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-[5vw] py-5">
        <Brand />
        <span
          role="status"
          className={
            "flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold " +
            (connected ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")
          }
        >
          <span className="size-2 rounded-full bg-current" />
          {connected
            ? "Connected"
            : room.state === "unavailable"
              ? "Disconnected"
              : room.state === "connecting"
                ? "Connecting…"
                : "Reconnecting…"}
        </span>
      </header>
      <div className="mx-auto max-w-xl px-4 py-10 sm:py-20">
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
          {room.state === "unavailable" ? (
            <InvitationErrorView message={room.message} />
          ) : (
            <>
              <div className="mx-auto mb-7 grid size-16 place-items-center rounded-2xl bg-blue-50 text-blue-700 ring-8 ring-blue-50/50 motion-safe:animate-pulse [&_svg]:size-8">
                <Icon name="clock" />
              </div>
              {connected ? (
                <>
                  <h1 className="text-center text-3xl">Waiting for interviewer</h1>
                  <p className="lead text-center">
                    Wait for the interviewer to start the session. Keep this tab open so you can
                    reconnect.
                  </p>
                  <div className="mt-8 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                    <h2 className="text-lg font-semibold wrap-anywhere">{room.room.title}</h2>
                    <dl className="mt-4 grid gap-4 border-t border-slate-200 pt-4 text-sm">
                      {[
                        ["Candidate", room.room.candidateName],
                        ["Duration", room.room.durationMinutes + " minutes"],
                        ["Status", "Not started"],
                      ].map(([label, value]) => (
                        <div className="flex justify-between gap-5" key={label}>
                          <dt className="text-slate-500">{label}</dt>
                          <dd className="text-right font-semibold wrap-anywhere">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </>
              ) : (
                <>
                  <h1 className="text-center text-3xl">Interview waiting room</h1>
                  <p className="lead text-center">
                    {room.state === "connecting"
                      ? "Checking your session…"
                      : "Connection interrupted. We’ll retry automatically in this tab."}
                  </p>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
