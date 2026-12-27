import { apiUrl } from "@/shared/services/api";
import { auth, AuthError } from "@/features/authentication/services/auth.api";
import { getAccessToken, clearAccessToken } from "@/features/authentication/services/auth-storage";

type Destination = { role: "interviewer"; interviewId: string } | { role: "candidate" };
type Guest = { interviewId: string; expiresAt: string };
export class InvitationError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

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
  if (!response.ok || !result.success)
    throw new InvitationError(result.message || "Unable to check invitation.", response.status);
  return result.data;
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

async function pendingKey(token: string) {
  if (!crypto.subtle) throw new Error("Open the secure HTTPS invitation link to join.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return "interview.pending." + encode(new Uint8Array(digest));
}

function save(key: string, credential: string) {
  try {
    sessionStorage.setItem(key, credential);
    if (sessionStorage.getItem(key) === credential) return;
  } catch {
    /* Storage may be disabled or full. */
  }
  throw new Error("Allow session storage in this tab and retry to keep your place.");
}

function activate(key: string, guestToken: string, guest: Guest) {
  save(guestKey(guest.interviewId), guestToken);
  sessionStorage.removeItem(key);
  return guest.interviewId;
}

export async function resolveInvitation(
  token: string,
  signal: AbortSignal,
): Promise<Destination | { role: "guest"; interviewId: string }> {
  try {
    return await request<Destination>("resolve", { token }, signal);
  } catch (error) {
    // Never admit on page load. A consumed link can only resume a pending session.
    if (!(error instanceof InvitationError) || error.status !== 410) throw error;
    const key = await pendingKey(token);
    const guestToken = sessionStorage.getItem(key);
    if (!guestToken) throw error;
    const guest = await request<Guest>("join", { token, guestToken, recover: true }, signal);
    signal.throwIfAborted();
    return { role: "guest", interviewId: activate(key, guestToken, guest) };
  }
}

export async function joinInvitation(token: string, displayName: string) {
  const key = await pendingKey(token);
  const guestToken = sessionStorage.getItem(key) ?? encode(crypto.getRandomValues(new Uint8Array(32)));
  save(key, guestToken);
  const guest = await request<Guest>("join", { token, displayName, guestToken });
  return activate(key, guestToken, guest);
}

export async function checkOwnerInvitation(id: string, token: string, signal: AbortSignal) {
  try {
    const result = await request<Destination>("resolve", { token }, signal);
    return result.role === "interviewer" && result.interviewId === id;
  } catch (error) {
    if (error instanceof InvitationError && error.status === 410) return false;
    throw error;
  }
}
