"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { auth, AuthError, type Profile, tokenKey } from "@/lib/auth";
import { Icon } from "@/components/icon";
import { Brand } from "@/components/brand";

export default function Dashboard() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const token = sessionStorage.getItem(tokenKey);
    if (!token) {
      router.replace("/login");
      return;
    }
    const controller = new AbortController();
    auth.me(token, controller.signal).then(setProfile).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof AuthError && [401, 404].includes(error.status)) {
        sessionStorage.removeItem(tokenKey);
        router.replace("/login");
      } else {
        setFailed(true);
      }
    });
    return () => controller.abort();
  }, [router]);

  function signOut() {
    sessionStorage.removeItem(tokenKey);
    window.location.replace("/login");
  }

  return (
    <main className="min-h-dvh bg-slate-50">
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-[5vw] py-6">
        <Brand />
        <button className="text-link" onClick={signOut}>Sign out</button>
      </header>
      <section className="mx-auto max-w-4xl px-6 py-16">
        {failed ? <div role="alert">Couldn’t load your profile. <button className="text-link" onClick={() => window.location.reload()}>Try again</button></div>
          : !profile ? <p role="status">Loading your workspace…</p> : (
            <>
              <h1 className="wrap-anywhere">Welcome, {profile.name}</h1>
              <p className="lead">Interviewer workspace</p>
              <div className="mt-10 rounded-2xl border border-slate-200 bg-white p-7">
                <h2 className="font-semibold">Account details</h2>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <span className="wrap-anywhere">{profile.email}</span>
                  {profile.emailVerified && <span className="flex items-center gap-1 text-sm text-emerald-700"><Icon name="check" /> Verified</span>}
                </div>
              </div>
            </>
          )}
      </section>
    </main>
  );
}
