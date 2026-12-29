"use client";

import { useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { bindDocument, type SyncState } from "../services/socket-provider";
import * as monaco from "monaco-editor";
import { MonacoBinding } from "y-monaco";
import * as Y from "yjs";
import { languageId } from "../utils/languages";

import "@/shared/services/monaco-workers";

export default function CollaborativeEditor({ language, socket }: { language: string; socket: Socket }) {
  const container = useRef<HTMLDivElement>(null);
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const mode = useRef(languageId(language));
  const history = useRef<Y.UndoManager | null>(null);
  const [sync, setSync] = useState<SyncState>("connecting");
  const [length, setLength] = useState(0);
  const [rejections, setRejections] = useState(0);
  const [failed, setFailed] = useState(false);

  // Language is presentation state. Keep the binding and undo stack intact.
  useEffect(() => {
    mode.current = languageId(language);
    if (modelRef.current) monaco.editor.setModelLanguage(modelRef.current, mode.current);
  }, [language]);

  useEffect(() => {
    const doc = new Y.Doc();
    const text = doc.getText("code");
    const resources: monaco.IDisposable[] = [];
    const count = () => setLength(text.length);
    text.observe(count);
    function dispose() {
      for (const resource of resources.splice(0).reverse()) resource.dispose();
      modelRef.current = null;
      history.current = null;
    }
    // Delay creation until the container has a layout. Cancel on an early unmount.
    const frame = requestAnimationFrame(() => {
      try {
        const model = monaco.editor.createModel(text.toString(), mode.current);
        // y-monaco uses Monaco offsets directly as Y.Text offsets, including newlines.
        model.setEOL(monaco.editor.EndOfLineSequence.LF);
        modelRef.current = model;
        resources.push(model);
        const editor = monaco.editor.create(container.current!, {
          model,
          readOnly: true,
          theme: "vs-dark",
          automaticLayout: true,
          ariaLabel: "Interview code",
          minimap: { enabled: false },
          fontSize: 15,
          lineHeight: 23,
          padding: { top: 14, bottom: 14 },
          scrollBeyondLastLine: false,
          tabSize: 2,
        });
        resources.push(editor);
        let writable = false;
        const unbind = bindDocument(socket, doc, (state) => {
          if (!history.current && (state === "ready" || state === "paused" || state === "ending")) {
            // Old Windows sessions can contain CRLF alongside LF. Delete only
            // the extra CRs through normal authorized Yjs updates before binding.
            const code = text.toString();
            if (code.includes("\r")) {
              if (state !== "ready") {
                model.setValue(code.replace(/\r\n/g, "\n"));
                setSync(state);
                return;
              }
              if (/\r(?!\n)/.test(code)) {
                setFailed(true);
                return;
              }
              // Remove the same Yjs IDs idempotently even if both peers reconnect.
              const offsets = Array.from(code.matchAll(/\r/g), (match) => match.index);
              while (offsets.length) {
                const batch = offsets.splice(-1024).reverse();
                doc.transact(() => {
                  for (const offset of batch) text.delete(offset, 1);
                });
              }
            }
            // Seed via an edit so even a single-line document retains LF on Windows.
            model.applyEdits([{ range: model.getFullModelRange(), text: text.toString() }]);
            const binding = new MonacoBinding(text, model, new Set([editor]));
            resources.push({ dispose: () => binding.destroy() });
            const undo = new Y.UndoManager(text, { trackedOrigins: new Set([binding]) });
            history.current = undo;
            resources.push({ dispose: () => undo.destroy() });
          }
          if (writable !== (state === "ready")) {
            writable = state === "ready";
            editor.updateOptions({ readOnly: !writable });
          }
          if (state === "rejected") setRejections((count) => count + 1);
          setSync(state);
        });
        resources.push({ dispose: unbind });
        const { CtrlCmd, Shift } = monaco.KeyMod;
        resources.push(
          editor.addAction({
            id: "local.undo",
            label: "Undo edit",
            keybindings: [CtrlCmd | monaco.KeyCode.KeyZ],
            run: () => {
              if (writable) history.current?.undo();
            },
          }),
        );
        resources.push(
          editor.addAction({
            id: "local.redo",
            label: "Redo edit",
            keybindings: [CtrlCmd | Shift | monaco.KeyCode.KeyZ, CtrlCmd | monaco.KeyCode.KeyY],
            run: () => {
              if (writable) history.current?.redo();
            },
          }),
        );
        count();
      } catch {
        dispose();
        setFailed(true);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      text.unobserve(count);
      dispose();
      doc.destroy();
    };
  }, [socket, rejections]);

  if (failed)
    return (
      <p role="alert" className="p-5">
        Could not open the editor. Hide and reopen it to retry.
      </p>
    );
  return (
    <>
      <div className="flex items-center gap-4 px-5 py-3 text-sm text-slate-300">
        <span className="mr-auto text-xs text-slate-400">
          {sync === "ready" ? "Editing live" : "Read only"}
        </span>
        <button disabled={sync !== "ready"} onClick={() => history.current?.undo()}>
          Undo
        </button>
        <button disabled={sync !== "ready"} onClick={() => history.current?.redo()}>
          Redo
        </button>
      </div>
      {sync === "connecting" && (
        <p role="status" className="px-5">
          Synchronizing code…
        </p>
      )}
      {rejections > 0 && (
        <p role="alert" className="px-5">
          Editing paused before your last change reached the server. The shared copy was reloaded.
        </p>
      )}
      {sync === "paused" && (
        <p role="status" className="px-5">
          Editing is paused by the server.
        </p>
      )}
      {sync === "ending" && (
        <p role="status" className="px-5">
          Saving final code. Editing is paused.
        </p>
      )}
      {sync === "failed" && (
        <p role="alert" className="px-5">
          Sync failed. Copy any unsent edits before hiding and reopening the editor.
        </p>
      )}
      <div ref={container} className="h-[clamp(340px,55dvh,840px)] lg:h-[clamp(360px,calc(100dvh-390px),1080px)] w-full" />
      <div className="border-t border-white/10 px-5 py-2 text-right text-xs text-slate-400">
        {length} characters
      </div>
    </>
  );
}
