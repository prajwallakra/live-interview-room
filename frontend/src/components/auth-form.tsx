"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { auth, AuthError, errorMessage, pendingKey, tokenKey, verifiedKey, useHydrated } from "@/lib/auth";
import { Icon } from "./icon";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const register = mode === "register";
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hydrated = useHydrated();
  const verified = hydrated && !register ? sessionStorage.getItem(verifiedKey) : null;

  useEffect(() => {
    if (register) return;
    if (sessionStorage.getItem(tokenKey)) {
      router.replace("/dashboard");
      return;
    }
  }, [register, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email")).trim().toLowerCase();
    const password = String(form.get("password"));
    setError("");
    setBusy(true);

    function verify(state: "sent" | "failed" | "unverified") {
      sessionStorage.setItem(pendingKey, JSON.stringify({
        email, state, until: state === "sent" ? Date.now() + 60000 : 0,
      }));
      sessionStorage.removeItem(verifiedKey);
      window.location.replace("/verify-email");
    }

    try {
      if (register) {
        await auth.register(String(form.get("name")).trim(), email, password);
        verify("sent");
      } else {
        const { accessToken } = await auth.login(email, password);
        sessionStorage.setItem(tokenKey, accessToken);
        sessionStorage.removeItem(pendingKey);
        sessionStorage.removeItem(verifiedKey);
        window.location.replace("/dashboard");
      }
    } catch (err) {
      if (err instanceof AuthError) {
        if (register && err.status === 503) return verify("failed");
        if (!register && err.status === 403) return verify("unverified");
      }
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{register ? "Create your account" : "Welcome back"}</h1>
      <p className="lead">{register ? "Set up your interviewer workspace." : "Sign in to your interviewer workspace."}</p>
      {verified && <p className="notice" role="status">Email verified. Sign in to continue.</p>}
      <form onSubmit={submit} method="post">
        {register && (
          <label>Full name
            <span className="field"><Icon name="user" />
              <input name="name" autoComplete="name" placeholder="Your full name" maxLength={100} required />
            </span>
          </label>
        )}
        <label>Email address
          <span className="field"><Icon name="email" />
            <input name="email" type="email" autoComplete="email" placeholder="you@example.com" defaultValue={verified ?? ""} required />
          </span>
        </label>
        <div>
          <label htmlFor="password">Password</label>
          <div className="field">
            <Icon name="lock" />
            <input id="password" name="password" type={visible ? "text" : "password"}
              autoComplete={register ? "new-password" : "current-password"}
              minLength={register ? 8 : 1} placeholder={register ? "At least 8 characters" : "Enter your password"} required />
            <button className="eye" type="button" aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible(!visible)}><Icon name={visible ? "hide" : "show"} /></button>
          </div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={!hydrated || busy}>
          {register ? (busy ? "Creating account…" : "Create account") : (busy ? "Signing in…" : "Sign in")}
          <Icon name="arrow" />
        </button>
      </form>
      <p className="switch">
        {register ? <>Already have an account? <Link href="/login">Sign in</Link></> :
          <>New to Live Interview Room? <Link href="/register">Create an account</Link></>}
      </p>
      {register && <p className="switch mt-3"><Link href="/verify-email">Verify an existing account</Link></p>}
    </>
  );
}
