import { z } from "zod";

export const createInterviewSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(120),
  problemStatement: z.string().trim().min(1).max(10000).optional(),
  description: z.string().trim().max(2000).optional(),
  durationMinutes: z.number().int().min(1).max(480),
  programmingLanguage: z.string().trim().min(1).max(40),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});

export type CreateInterviewInput = z.infer<typeof createInterviewSchema>;

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000),
  status: z.enum(["all", "scheduled", "live", "ended"]).default("all"),
});

export const invitationSchema = z.strictObject({
  email: z.string().trim().max(254).email("Enter a valid email address."),
  token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
});
