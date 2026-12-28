import { request } from "@/features/interview-management/services/interview.api";
import type { Timeline } from "../types/private-note.types";

const path = (id: string) => `/${encodeURIComponent(id)}/notes`;
const entry = (id: string, noteId: string) => `${path(id)}/${encodeURIComponent(noteId)}`;

export const privateNotesApi = {
  get: (id: string, signal: AbortSignal) =>
    request<Timeline>(path(id), { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }),
  add: (id: string, content: string, requestId: string, version: string | null) =>
    request<Timeline>(path(id), {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: version === null ? { "If-None-Match": "*" } : { "If-Match": version },
      body: JSON.stringify({ content, requestId }),
    }),
  save: (id: string, noteId: string, content: string, version: string) =>
    request<Timeline>(entry(id, noteId), {
      method: "PUT", signal: AbortSignal.timeout(15000), keepalive: true,
      headers: { "If-Match": version }, body: JSON.stringify({ content }),
    }),
  remove: (id: string, noteId: string, version: string) =>
    request<Timeline>(entry(id, noteId), {
      method: "DELETE", signal: AbortSignal.timeout(15000), keepalive: true,
      headers: { "If-Match": version },
    }),
};
