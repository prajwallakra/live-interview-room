import { z } from "zod";

export const createInterviewSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(120),
  problemStatement: z.string().trim().min(1, "Problem statement is required.").max(10000),
  description: z.string().trim().max(2000).optional(),
  durationMinutes: z.number().int().min(1).max(480),
  programmingLanguage: z.string().trim().min(1).max(40).default("JavaScript"),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});

export type CreateInterviewInput = z.infer<typeof createInterviewSchema>;

export const problemStatementSchema = createInterviewSchema.pick({ problemStatement: true }).strict();

export const pageSchema = z
  .object({
    dateField: z.enum(["createdAt", "scheduledAt"]).default("createdAt"),
    from: z.iso.datetime({ offset: true }).optional(),
    until: z.iso.datetime({ offset: true }).optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(6),
    status: z
      .enum([
        "all",
        "scheduled",
        "live",
        "ended",
        "cancelled",
        "NOT_STARTED",
        "LIVE",
        "ENDED",
        "CANCELLED",
      ])
      .default("all")
      .transform((value) => {
        const aliases = {
          NOT_STARTED: "scheduled",
          LIVE: "live",
          ENDED: "ended",
          CANCELLED: "cancelled",
        } as const;
        return value === "NOT_STARTED" || value === "LIVE" || value === "ENDED" || value === "CANCELLED"
          ? aliases[value]
          : value;
      }),
  })
  .refine(({ from, until }) => !from || !until || Date.parse(from) < Date.parse(until), {
    message: "End date must follow the start date.",
    path: ["until"],
  });

export const invitationSchema = z.strictObject({
  email: z.string().trim().max(254).email("Enter a valid email address."),
  token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
});
