import * as Y from "yjs";
import { starterCode } from "../utils/starter-code.js";

export const MAX_UPDATE = 64 * 1024;
export const MAX_STATE = 512 * 1024;

// The editor emits Yjs V1 text transactions. Reject other content types
// before decoding their payloads, and require the entire frame to be consumed.
function decodeText(update: Uint8Array, snapshot = false) {
  let decoder: Y.UpdateDecoderV1 | undefined;
  let operations = 0;
  // Full state also contains Yjs tombstones and accumulated delete ranges.
  const limit = snapshot ? MAX_STATE : 2048;
  class TextDecoderV1 extends Y.UpdateDecoderV1 {
    constructor(input: ConstructorParameters<typeof Y.UpdateDecoderV1>[0]) {
      super(input);
      decoder = this;
    }

    override readInfo() {
      const info = super.readInfo();
      // The top two bits indicate left/right origins. V1 string content is 4.
      const kind = info & 0x3f;
      if ((kind !== 4 && !(snapshot && kind === 1)) || ++operations > limit)
        throw new Error("Expected plain text");
      return info;
    }

    override readDsLen() {
      const length = super.readDsLen();
      if (!length || length > (snapshot ? 0xffffffff : 100_000) || ++operations > limit)
        throw new Error("Invalid deletion");
      return length;
    }
  }
  const decoded = Y.decodeUpdateV2(update, TextDecoderV1);
  if (decoder?.restDecoder.pos !== update.length) throw new Error("Invalid frame");
  return decoded;
}

export class LiveDocument {
  private readonly doc = new Y.Doc();

  constructor(language: string, snapshot?: Uint8Array, initialCode?: string) {
    const text = this.doc.getText("code");
    if (snapshot === undefined) {
      text.insert(0, initialCode ?? starterCode(language));
      return;
    }
    try {
      if (!snapshot.length || snapshot.length > MAX_STATE) throw new Error("Invalid snapshot size");
      const { structs, ds } = decodeText(snapshot, true);
      const clocks = new Map<number, number>();
      for (const item of structs) {
        if (
          !(item instanceof Y.Item) ||
          item.parentSub !== null ||
          (item.parent !== null && String(item.parent) !== "code") ||
          !item.length ||
          item.id.client > 0xffffffff ||
          item.id.clock !== (clocks.get(item.id.client) ?? 0) ||
          item.id.clock + item.length > 0xffffffff
        )
          throw new Error("Invalid snapshot structure");
        clocks.set(item.id.client, item.id.clock + item.length);
      }
      for (const [client, ranges] of ds.clients) {
        const end = clocks.get(client) ?? 0;
        if (ranges.some((range) => range.clock + range.len > end))
          throw new Error("Invalid snapshot deletion");
      }
      Y.applyUpdate(this.doc, snapshot);
      if (
        this.doc.store.pendingStructs ||
        this.doc.store.pendingDs ||
        this.doc.share.size !== 1 ||
        this.doc.store.clients.size > 512 ||
        text.length > 100_000 ||
        Y.encodeStateAsUpdate(this.doc).length > MAX_STATE
      )
        throw new Error("Invalid snapshot");
    } catch {
      this.doc.destroy();
      throw new Error("Unable to restore the interview document");
    }
  }

  code() { return this.doc.getText("code").toString(); }

  snapshot() {
    const bytes = Y.encodeStateAsUpdate(this.doc);
    if (bytes.length > MAX_STATE) throw new Error("Snapshot too large");
    return Buffer.from(bytes);
  }

  sync(vector: Uint8Array) {
    const clocks = Y.decodeStateVector(vector);
    if (Y.encodeStateVector(clocks).length !== vector.length) throw new Error("Invalid vector");
    return Y.encodeStateAsUpdate(this.doc, vector);
  }

  apply(update: Uint8Array, canCommit?: () => boolean) {
    const { structs } = decodeText(update);
    for (const item of structs) {
      if (
        !(item instanceof Y.Item) ||
        !(item.content instanceof Y.ContentString) ||
        // Monaco normalizes incoming line breaks. Require one shared LF offset space.
        item.content.str.includes("\r") ||
        item.parentSub !== null ||
        (item.parent !== null && String(item.parent) !== "code") ||
        !item.length ||
        item.id.client > 0xffffffff ||
        item.id.clock > 0xffffffff
      )
        throw new Error("Expected plain code");
    }
    // Yjs transactions do not roll back. Check integration and missing dependencies
    // in a disposable document before touching the live instance.
    const check = new Y.Doc();
    try {
      const text = check.getText("code");
      Y.applyUpdate(check, Y.encodeStateAsUpdate(this.doc));
      Y.applyUpdate(check, update);
      if (
        check.store.pendingStructs ||
        check.store.pendingDs ||
        check.share.size !== 1 ||
        check.store.clients.size > 512 ||
        text.length > 100_000 ||
        Y.encodeStateAsUpdate(check).length > MAX_STATE
      )
        throw new Error("Invalid document");
    } finally {
      check.destroy();
    }

    // Relay only the integrated delta. A duplicate produces no update event.
    let delta: Uint8Array | undefined;
    const collect = (bytes: Uint8Array) => {
      delta = bytes;
    };
    this.doc.on("update", collect);
    try {
      // Validation can cross the deadline. null means denied, undefined means duplicate.
      if (canCommit && !canCommit()) return null;
      Y.applyUpdate(this.doc, update);
      return delta;
    } finally {
      this.doc.off("update", collect);
    }
  }

  destroy() {
    this.doc.destroy();
  }
}
