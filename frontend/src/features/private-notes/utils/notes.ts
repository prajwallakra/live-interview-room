import { InterviewApiError } from "@/features/interview-management/services/interview.api";

export const MAX_NOTE_LENGTH = 10_000;

export function noteError(cause: unknown) {
  if (cause instanceof InterviewApiError) {
    if ([401, 403, 404, 409].includes(cause.status)) return "unavailable";
    if (cause.status === 413) return "limit";
    if (cause.status === 412) return "conflict";
  }
  return "network";
}
