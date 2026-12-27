import Image from "next/image";

export function Brand() {
  return <div className="brand">
    <Image src="/mark.svg" alt="" width={36} height={36} />
    Live Interview Room
  </div>;
}
