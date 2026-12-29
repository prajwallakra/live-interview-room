import * as Y from "yjs";

const maxBytes = 64 * 1024;

// A later transaction may depend on IDs introduced by an earlier one.
// Keep one packet in flight and combine only edits waiting for its acknowledgement.
export function updateQueue(
  transmit: (bytes: Uint8Array, done: (result: "accepted" | "limited" | "failed") => void) => void,
  failed: () => void,
) {
  const pending: Uint8Array[] = [];
  let busy = false;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    stopped = true;
    clearTimeout(retry);
    pending.length = 0;
  }

  function fail() {
    stop();
    failed();
  }

  function drain() {
    if (stopped || busy || !pending.length) return;
    busy = true;
    let count = 1;
    let size = pending[0].length;
    // Even the smallest delete range takes two bytes. Keep merged packets
    // below the server's 2,048-operation cap. Send larger edits individually.
    while (count < pending.length && count < 32 && size + pending[count].length <= 4096) {
      size += pending[count++].length;
    }
    const batch = pending.splice(0, count);
    const packet = batch.length === 1 ? batch[0] : Y.mergeUpdates(batch);
    function send() {
      if (stopped) return;
      transmit(packet, (result) => {
        if (stopped) return;
        if (result === "failed") return fail();
        if (result === "limited") {
          retry = setTimeout(send, 100);
          return;
        }
        busy = false;
        drain();
      });
    }
    send();
  }

  return {
    push(bytes: Uint8Array) {
      if (stopped) return;
      if (bytes.length > maxBytes || pending.length >= 512) return fail();
      pending.push(bytes);
      drain();
    },
    stop,
  };
}
