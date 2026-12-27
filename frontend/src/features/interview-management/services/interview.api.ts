import { clearAccessToken, getAccessToken } from "@/features/authentication/services/auth-storage";
import { apiUrl } from "@/shared/services/api";
import type { Interview, Filter, InterviewPage, CreatedInterview } from "../types/interview.types";

export class InterviewApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const response = await fetch(`${apiUrl}/api/interviews${path}`, {
    cache: "no-store",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const result = (await response.json().catch(() => null)) as {
    success?: boolean;
    data?: T;
    message?: string;
  } | null;
  if (!response.ok || !result?.success || result.data === undefined) {
    if (response.status === 401 && token && clearAccessToken(token)) {
      window.location.replace("/login");
    }
    throw new InterviewApiError(
      result?.message || "Could not reach the interview service.",
      response.status,
    );
  }
  return result.data;
}

export const interviewApi = {
  list: (page: number, status: Filter, signal: AbortSignal) =>
    request<InterviewPage>(
      `?page=${page}&limit=6&status=${status === "notStarted" ? "NOT_STARTED" : status}`,
      { signal },
    ),
  invite: (id: string, email: string, token: string) =>
    request<{ sent: boolean }>(`/${encodeURIComponent(id)}/send-invitation`, {
      method: "POST",
      body: JSON.stringify({ email, token }),
    }),
  get: (id: string) => request<Interview>(`/${encodeURIComponent(id)}`),
  create: (data: {
    title: string;
    problemStatement: string;
    durationMinutes: number;
    programmingLanguage?: string;
    scheduledAt?: string;
  }) => request<CreatedInterview>("", { method: "POST", body: JSON.stringify(data) }),
  regenerate: (id: string) =>
    request<CreatedInterview>(`/${encodeURIComponent(id)}/regenerate-invitation`, { method: "POST" }),
  start: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/start`, { method: "PATCH" }),
  end: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/end`, { method: "PATCH" }),
  cancel: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/cancel`, { method: "PATCH" }),
};
