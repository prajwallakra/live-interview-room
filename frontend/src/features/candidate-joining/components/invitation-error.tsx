export function InvitationErrorView({ message }: { message: string }) {
  return (
    <div role="alert">
      <h1 className="text-2xl">Unable to join</h1>
      <p className="mt-3 leading-7 text-slate-600">{message}</p>
      <button className="text-link mt-5" onClick={() => window.location.reload()}>
        Retry
      </button>
    </div>
  );
}
