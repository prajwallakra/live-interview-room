export interface Interview {
  id: string;
  title: string;
  description?: string;
  problemStatement?: string;
  candidateName?: string;
  invitationStatus: "pending" | "consumed" | "expired" | "revoked";
  durationMinutes: number;
  programmingLanguage: string;
  scheduledAt?: string;
  status: "scheduled" | "live" | "ended" | "cancelled";
  createdAt: string;
  updatedAt: string;
}

export interface CreatedInterview extends Interview {
  invitationLink: string;
}

export type Filter = "all" | Exclude<Interview["status"], "cancelled">;
export interface InterviewPage {
  items: Interview[];
  counts: Record<Filter, number>;
  page: number;
  pageSize: number;
}
