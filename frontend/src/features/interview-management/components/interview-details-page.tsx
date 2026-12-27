"use client";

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
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-[5vw] py-6">
        <Brand />
        <Link className="text-link" href="/dashboard">
          Dashboard
        </Link>
      </header>
      <section className="mx-auto max-w-6xl px-4 py-9 sm:px-8 sm:py-12">
        <InterviewDetails key={id} id={id} />
      </section>
    </main>
  );
}
