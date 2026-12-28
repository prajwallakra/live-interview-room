import { Suspense } from "react";
import { ReplayPage } from "@/features/session-replay/components/replay-page";

type Props = { params: Promise<{ id: string }> };

async function Content({ params }: Props) {
  const { id } = await params;
  return <ReplayPage id={id} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<p role="status" className="p-8">Loading replay…</p>}>
    <Content {...props} />
  </Suspense>;
}
