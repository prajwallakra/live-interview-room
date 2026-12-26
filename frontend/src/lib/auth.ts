import { useSyncExternalStore } from "react";

const api = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000").replace(/\/$/, "");
export const tokenKey = "interview.accessToken";
export const pendingKey = "interview.verification";
export const verifiedKey = "interview.verifiedEmail";

// Wait for hydration before reading per-tab form state.
const subscribe = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
}

export class AuthError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

export function errorMessage(error: unknown) {
  return error instanceof AuthError ? error.message : "Couldn’t reach the server. Please try again.";
}

async function request<T>(path: string, options: RequestInit): Promise<T> {
  const response = await fetch(`${api}/api/auth/${path}`, {
    cache: "no-store",
    ...options,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success) {
    const message = response.status >= 500 && response.status !== 503
      ? "The service is unavailable. Please try again."
      : result?.errors?.[0]?.message || result?.message || "Please check your details and try again.";
    throw new AuthError(message, response.status, result?.retryAfterSeconds);
  }
  return result.data;
}

function post<T>(path: string, body: Record<string, string>) {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const auth = {
  register: (name: string, email: string, password: string) =>
    post<void>("register", { name, email, password }),
  login: (email: string, password: string) =>
    post<{ accessToken: string; user: Profile }>("login", { email, password }),
  google: (idToken: string) =>
    post<{ accessToken: string; user: Profile }>("google", { idToken }),
  verify: (email: string, otp: string) => post<void>("verify-otp", { email, otp }),
  resend: (email: string) => post<void>("resend-otp", { email }),
  me: (token: string, signal: AbortSignal) =>
    request<Profile>("me", { headers: { Authorization: `Bearer ${token}` }, signal }),
};
