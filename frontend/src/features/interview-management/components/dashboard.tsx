"use client";

import { useState } from "react";
import { Brand } from "@/shared/components/brand";
import { Icon } from "@/shared/components/icon";
import { useAuth } from "@/features/authentication/hooks/use-auth";
import { InterviewList } from "./interview-list";
import { CreateInterviewDialog } from "./create-interview-dialog";

export function Dashboard() {
  const { profile, failed, signOut } = useAuth();
  const [creating, setCreating] = useState(false);
  const [revision, setRevision] = useState(0);
  return (
    <main className="min-h-dvh bg-[#f6f8fc]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1720px] items-center justify-between px-4 py-5 sm:px-8">
          <Brand />
          {profile && (
            <details className="relative">
              <summary
                aria-label="Account menu"
                className="flex cursor-pointer list-none items-center gap-2.5 text-sm font-semibold"
              >
                <span className="grid size-9 place-items-center rounded-full bg-indigo-100 text-indigo-800">
                  {profile.name
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((word) => word[0])
                    .join("")
                    .toUpperCase()}
                </span>
                <span className="hidden max-w-48 truncate sm:block">{profile.name}</span>
                <Icon name="down" />
              </summary>
              <div className="absolute right-0 z-10 mt-3 w-64 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-lg">
                <p className="wrap-anywhere font-medium">{profile.email}</p>
                {profile.emailVerified && (
                  <p className="mt-1 text-xs text-emerald-700">Verified email</p>
                )}
                <button className="text-link mt-4" onClick={signOut}>
                  Sign out
                </button>
              </div>
            </details>
          )}
        </div>
      </header>
      <section className="mx-auto max-w-[1720px] px-4 py-9 sm:px-8 sm:py-10">
        {failed ? (
          <p role="alert">
            Couldn’t load your profile.{" "}
            <button className="text-link" onClick={() => window.location.reload()}>
              Retry
            </button>
          </p>
        ) : !profile ? (
          <p role="status">Loading your workspace…</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-5">
              <div>
                <h1>Dashboard</h1>
                <p className="mt-2 text-slate-600">Manage your interviews and candidate invitations.</p>
              </div>
              <button className="primary mt-0! w-full px-5 sm:w-auto" onClick={() => setCreating(true)}>
                <Icon name="plus" />
                Create Interview
              </button>
            </div>
            <InterviewList key={revision} create={() => setCreating(true)} />
            {creating && (
              <CreateInterviewDialog
                close={() => setCreating(false)}
                created={() => setRevision((v) => v + 1)}
              />
            )}
          </>
        )}
      </section>
    </main>
  );
}
