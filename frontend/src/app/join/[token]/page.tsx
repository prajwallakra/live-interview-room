import { Suspense } from "react";
import { Join } from "@/features/candidate-joining/components/join";

type Props = { params: Promise<{ token: string }> };

async function Content({ params }: Props) {
  const { token } = await params;
  return <Join key={token} token={token} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<p role="status">Loading…</p>}><Content {...props} /></Suspense>;
}
