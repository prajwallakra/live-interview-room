"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { auth, AuthError, errorMessage, pendingKey, verifiedKey, useHydrated } from "@/features/authentication/services/auth.api";
import { Icon } from "@/shared/components/icon";

export function VerifyEmail() {
  const hydrated = useHydrated();
  return hydrated ? <VerificationForm /> : <p role="status">Loading verification…</p>;
}

function VerificationForm() {
  const [pending] = useState<{ email: string; state: string; until: number } | null>(() => {
    const saved = sessionStorage.getItem(pendingKey);
    return saved ? JSON.parse(saved) : null;
  });
  const [email, setEmail] = useState(pending?.email ?? "");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState<"verify" | "send" | null>(null);
  const [notice, setNotice] = useState(pending?.state === "unverified"
    ? "Verify your email before signing in. You can request a new code below." : "");
  const [error, setError] = useState(pending?.state === "failed"
    ? "Account created. We couldn’t send the email. Request a new code below." : "");
  const [until, setUntil] = useState(pending?.until ?? 0);
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((until - Date.now()) / 1000)));

  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) clearInterval(timer);
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [until]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const resend = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "send";
    const address = email.trim().toLowerCase();
    setBusy(resend ? "send" : "verify");
    setError("");
    setNotice("");
    try {
      if (resend) {
        await auth.resend(address);
        const until = Date.now() + 60000;
        sessionStorage.setItem(pendingKey, JSON.stringify({ email: address, state: "sent", until }));
        setUntil(until);
        setOtp("");
        setNotice("Check your inbox for the new code.");
      } else {
        await auth.verify(address, otp);
        sessionStorage.removeItem(pendingKey);
        sessionStorage.setItem(verifiedKey, address);
        window.location.replace("/login");
      }
    } catch (err) {
      if (err instanceof AuthError && err.retryAfterSeconds) {
        setUntil(Date.now() + err.retryAfterSeconds * 1000);
      }
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <h1>Verify your email</h1>
      <p className="lead">Enter the six-digit code from your inbox. It expires in 10 minutes.</p>
      <form method="post" onSubmit={submit}>
        <label>Email address
          <span className="field"><Icon name="email" />
            <input type="email" required autoComplete="email" value={email} placeholder="you@example.com"
              disabled={!!busy} onChange={event => {
                setEmail(event.target.value);
                setError(""); setNotice(""); setOtp("");
                setUntil(0); setSeconds(0);
                sessionStorage.removeItem(pendingKey);
              }} />
          </span>
        </label>
        <label>Verification code
          <span className="field"><Icon name="lock" />
            <input inputMode="numeric" autoComplete="one-time-code" className="tracking-[0.35em]"
              placeholder="000000" value={otp} disabled={!!busy} maxLength={6}
              onChange={event => setOtp(event.target.value.replace(/\D/g, ""))} />
          </span>
        </label>
        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}
        <button className="primary" value="verify" disabled={!!busy || otp.length !== 6}>
          {busy === "verify" ? "Verifying…" : "Verify email"}<Icon name="arrow" />
        </button>
        <button className="text-link" value="send" disabled={!!busy || seconds > 0}>
          {seconds ? `Resend code in ${seconds}s` : busy === "send" ? "Sending…" : "Resend code"}
        </button>
      </form>
      <p className="switch"><Link href="/login">Back to sign in</Link></p>
    </>
  );
}
