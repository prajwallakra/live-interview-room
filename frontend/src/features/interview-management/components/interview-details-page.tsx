"use client";

import { Icon } from "@/shared/components/icon";
import Link from "next/link";
import { useAuth } from "@/features/authentication/hooks/use-auth";
import { Brand } from "@/shared/components/brand";
import { InterviewDetails } from "./interview-details";

export function InterviewDetailsPage({ id }: { id: string }) {
  const { profile, failed } = useAuth();
  if (failed)
    return (
      <p role="alert">
        Couldn’t load your profile.{" "}
        <button className="text-link" onClick={() => window.location.reload()}>
          Retry
        </button>
      </p>
    );
  if (!profile) return <p role="status">Checking your session…</p>;
  return (
    <main className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <Brand />
          <Link
            className="text-link flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 hover:bg-blue-100"
            href="/dashboard"
          >
            <Icon name="back" /> <span className="sr-only sm:not-sr-only">Back to interviews</span>
          </Link>
        </div>
      </header>
      <section className="mx-auto max-w-[1920px] px-4 py-6 sm:px-8 sm:py-6">
        <InterviewDetails key={`${profile.id}:${id}`} id={id} />
      </section>
    </main>
  );
}
