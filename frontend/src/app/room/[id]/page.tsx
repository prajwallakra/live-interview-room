import { Suspense } from "react";
import { Room } from "@/features/candidate-joining/components/room";

type Props = { params: Promise<{ id: string }> };

async function Content({ params }: Props) {
  const { id } = await params;
  return <Room key={id} id={id} guest />;
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<p role="status">Loading…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
