import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "@/shared/components/icon";

export function InterviewDialog({
  title,
  busy,
  close,
  children,
}: {
  title: string;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="m-auto max-h-[94dvh] w-[min(34rem,94vw)] rounded-2xl p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs sm:p-8"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id={heading} className="text-2xl font-bold tracking-tight">
          {title}
        </h2>
        <button
          aria-label="Close"
          disabled={busy}
          onClick={close}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
