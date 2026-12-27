import { Suspense } from "react";
import { Room } from "@/features/candidate-joining/components/room";

type Props = { params: Promise<{ id: string }> };

async function Content({ params }: Props) {
  const { id } = await params;
  return <main className="mx-auto max-w-xl px-6 py-20"><h1>Interview room</h1><Room id={id} guest /></main>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<p role="status">Loading…</p>}><Content {...props} /></Suspense>;
}
