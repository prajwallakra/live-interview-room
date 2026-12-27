import { apiUrl } from "@/shared/services/api";
import { auth, AuthError } from "@/features/authentication/services/auth.api";
import { getAccessToken, clearAccessToken } from "@/features/authentication/services/auth-storage";

type Destination = { role: "interviewer"; interviewId: string } | { role: "candidate" };
type Guest = { interviewId: string; guestToken: string; expiresAt: string };

export const guestKey = (id: string) => "interview.guest." + id;

async function request<T>(action: "resolve" | "join", body: object, signal?: AbortSignal): Promise<T> {
  const jwt = getAccessToken();
  const response = await fetch(apiUrl + "/api/invites/" + action, {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal,
    headers: { "Content-Type": "application/json", ...(jwt ? { Authorization: "Bearer " + jwt } : {}) },
    body: JSON.stringify(body),
  });
  // A guest API error alone is never evidence that the interviewer session ended.
  if (action === "resolve" && jwt && response.status === 401 && signal) {
    try {
      await auth.me(jwt, signal);
    } catch (error) {
      if (error instanceof AuthError && error.status === 401 && clearAccessToken(jwt)) {
        return request<T>("resolve", body, signal);
      }
      throw error;
    }
  }
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || "Unable to check invitation.");
  return result.data;
}

export function resolveInvitation(token: string, signal: AbortSignal) {
  return request<Destination>("resolve", { token }, signal);
}

export async function joinInvitation(token: string, displayName: string) {
  const guest = await request<Guest>("join", { token, displayName });
  sessionStorage.setItem(guestKey(guest.interviewId), guest.guestToken);
  return guest.interviewId;
}
