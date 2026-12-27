import { z } from "zod";
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const invitation = z.strictObject({ token: secret });
export const admission = invitation.extend({
  displayName: z.string().trim().min(1).max(80),
});
