import { rememberInvitation } from "./owner-invitation";
import { clearAccessToken, getAccessToken } from "@/features/authentication/services/auth-storage";
import { apiUrl } from "@/shared/services/api";
import type {
  Interview,
  Filter,
  DateFilter,
  InterviewPage,
  CreatedInterview,
} from "../types/interview.types";

export class InterviewApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: string | null,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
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
      response.headers.get("Retry-After"),
    );
  }
  return result.data;
}

export const interviewApi = {
  list: (page: number, status: Filter, dates: DateFilter, signal: AbortSignal) => {
    const query = new URLSearchParams({
      page: String(page),
      limit: "6",
      status: status === "notStarted" ? "NOT_STARTED" : status,
      dateField: dates.dateField,
    });
    if (dates.from) query.set("from", new Date(dates.from + "T00:00:00").toISOString());
    if (dates.to) {
      const until = new Date(dates.to + "T00:00:00");
      until.setDate(until.getDate() + 1);
      query.set("until", until.toISOString());
    }
    return request<InterviewPage>("?" + query, { signal });
  },
  updateProblem: (id: string, problemStatement: string) =>
    request<{ problemStatement: string }>(`/${encodeURIComponent(id)}/problem-statement`, {
      method: "PATCH",
      body: JSON.stringify({ problemStatement }),
    }),
  remove: (id: string) => request<{ id: string }>("/" + encodeURIComponent(id), { method: "DELETE" }),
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
  }) =>
    request<CreatedInterview>("", { method: "POST", body: JSON.stringify(data) }).then(
      rememberInvitation,
    ),
  regenerate: (id: string, replaceAdmitted: boolean) =>
    request<CreatedInterview>(`/${encodeURIComponent(id)}/regenerate-invitation`, {
      method: "POST",
      body: JSON.stringify({ replaceAdmitted }),
    }).then(rememberInvitation),
  start: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/start`, { method: "PATCH" }),
  end: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/end`, { method: "PATCH" }),
  cancel: (id: string) => request<Interview>(`/${encodeURIComponent(id)}/cancel`, { method: "PATCH" }),
};
