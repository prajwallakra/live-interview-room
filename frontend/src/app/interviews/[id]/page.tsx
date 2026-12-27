import { InterviewDetailsPage } from "@/features/interview-management/components/interview-details-page";
import { Suspense } from "react";

async function InterviewContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InterviewDetailsPage id={id} />;
}

export default function InterviewPage(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<main className="min-h-dvh bg-slate-50 p-8" role="status">Loading interview…</main>}><InterviewContent params={props.params} /></Suspense>;
}
