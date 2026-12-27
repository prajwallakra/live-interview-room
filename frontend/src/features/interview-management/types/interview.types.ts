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
  status: "NOT_STARTED" | "LIVE" | "ENDED" | "CANCELLED";
  invitationExpiresAt?: string;
  consumedAt?: string;
  guestExpiresAt?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedInterview extends Interview {
  invitationLink: string;
}

export type Filter = "all" | "notStarted" | "live" | "ended";
export interface InterviewPage {
  items: Interview[];
  counts: Record<Filter | "cancelled", number>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export type DateFilter = {
  dateField: "createdAt" | "scheduledAt";
  from: string;
  to: string;
};
