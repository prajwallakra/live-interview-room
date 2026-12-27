"use client";

import type { Profile } from "../types/auth.types";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clearAccessToken, getAccessToken, onSessionChange } from "../services/auth-storage";
import { auth, AuthError } from "@/features/authentication/services/auth.api";
export function useAuth() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    const controller = new AbortController();
    const unsubscribe = onSessionChange(() => {
      if (getAccessToken() !== token)
        window.location.replace(getAccessToken() ? window.location.href : "/login");
    });
    auth
      .me(token, controller.signal)
      .then(setProfile)
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof AuthError && [401, 404].includes(error.status)) {
          if (clearAccessToken(token)) router.replace("/login");
        } else {
          setFailed(true);
        }
      });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [router]);

  function signOut() {
    clearAccessToken(getAccessToken());
    window.location.replace("/login");
  }

  return { profile, failed, signOut };
}
