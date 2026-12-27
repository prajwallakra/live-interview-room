import { z } from "zod";
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const invitation = z.strictObject({ token: secret });
const guestToken = secret.refine(
  (value) => Buffer.from(value, "base64url").toString("base64url") === value,
);
export const admission = z
  .union([
    invitation.extend({
      guestToken: guestToken.optional(),
      displayName: z.string().trim().min(1).max(80),
    }),
    invitation.extend({ recover: z.literal(true), guestToken }),
  ])
  .refine((input) => input.token !== input.guestToken);
