type Operation = { retain: number } | { insert: string } | { delete: number };
type Event = { sequence: number; elapsedMs: number; actor: "interviewer" | "candidate" } &
  ({ type: "language"; language: string } | { type: "edit"; operations: Operation[] });
type Metadata = { title: string; problemStatement?: string; startedAt?: string; language: string };
export type Recording = Metadata & {
  status: "complete" | "partial";
  initialCode: string;
  initialLanguage: string;
  durationMs: number;
  events: Event[];
};
export type Replay = Recording | (Metadata & { status: "unavailable" });

type Frame = { code: string; language: string; index: number };

function apply(frame: Frame, event: Event): Frame {
  const index = frame.index + 1;
  if (event.type === "language") return { ...frame, language: event.language, index };
  let code = "";
  let cursor = 0;
  for (const op of event.operations) {
    if ("insert" in op) code += op.insert;
    else {
      if ("retain" in op) code += frame.code.slice(cursor, cursor + op.retain);
      cursor += "retain" in op ? op.retain : op.delete;
    }
  }
  return { code: code + frame.code.slice(cursor), language: frame.language, index };
}

// Bound full text copies even for large documents. Seek by time, then by sequence.
export function timeline({ initialCode, initialLanguage, events }: Recording) {
  const first = { code: initialCode, language: initialLanguage, index: 0 };
  const stride = Math.max(250, Math.ceil(events.length / 32));
  const frames = [first];
  let frame = first;
  for (const event of events) {
    frame = apply(frame, event);
    if (frame.index % stride === 0) frames.push(frame);
  }
  // Forward playback reuses the most recent frame, including across idle ticks.
  let previous = first;
  return (ms: number) => {
    let low = 0, high = events.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (events[mid].elapsedMs <= ms) low = mid + 1;
      else high = mid;
    }
    let result = frames[Math.floor(low / stride)];
    if (previous.index >= result.index && previous.index <= low) result = previous;
    while (result.index < low) result = apply(result, events[result.index]);
    previous = result;
    return result;
  };
}

export function position(start: number, delta: number, speed: number, limit: number) {
  return Math.min(limit, Math.max(0, start + delta * speed));
}

export function playbackLimit(data: Recording) {
  return data.status === "partial"
    ? Math.min(data.durationMs, data.events.at(-1)?.elapsedMs ?? 0)
    : data.durationMs;
}

export function notePosition(interviewDurationMs: number, remainingMs: number, limit: number) {
  const elapsed = interviewDurationMs - remainingMs;
  if (!Number.isSafeInteger(interviewDurationMs) || interviewDurationMs <= 0 ||
      !Number.isSafeInteger(remainingMs) || remainingMs < 0 || elapsed < 0 ||
      !Number.isSafeInteger(limit) || elapsed > limit) return null;
  return elapsed;
}
