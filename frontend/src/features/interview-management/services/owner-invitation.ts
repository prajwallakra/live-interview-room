import type { CreatedInterview, Interview } from "../types/interview.types";
import { checkOwnerInvitation } from "@/features/candidate-joining/services/invitation.api";

const key = (id: string) => "interview.share." + id;

export function forgetInvitation(id: string) {
  try {
    sessionStorage.removeItem(key(id));
  } catch {
    /* Storage may be disabled. */
  }
}

export function rememberInvitation(item: CreatedInterview) {
  try {
    sessionStorage.setItem(key(item.id), item.invitationLink);
  } catch {
    /* Creation still shows the link. */
  }
  return item;
}

// Only show a tab-local link after verifying that it still belongs to this
// owner and interview. A different tab may already have rotated it.
export async function currentInvitation(item: Interview, signal: AbortSignal) {
  if (item.status !== "NOT_STARTED" || item.invitationStatus !== "pending") {
    forgetInvitation(item.id);
    return;
  }
  try {
    const link = sessionStorage.getItem(key(item.id));
    if (!link) return;
    const url = new URL(link);
    const token = url.pathname.match(/^\/join\/([a-zA-Z0-9_-]{43})$/)?.[1];
    if (token && url.origin === location.origin && (await checkOwnerInvitation(item.id, token, signal)))
      return { ...item, invitationLink: location.origin + url.pathname };
    if (!signal.aborted && sessionStorage.getItem(key(item.id)) === link) forgetInvitation(item.id);
  } catch {
    /* Never display an unverified link. */
  }
}
