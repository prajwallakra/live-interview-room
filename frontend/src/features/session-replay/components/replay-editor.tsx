"use client";

import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor";
import "@/shared/services/monaco-workers";
import { languageId } from "@/features/live-collaboration/utils/languages";

export default function ReplayEditor({ code, language }: { code: string; language: string }) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  useEffect(() => {
    const instance = monaco.editor.create(container.current!, {
      value: "", theme: "vs-dark", automaticLayout: true, readOnly: true, domReadOnly: true,
      minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: 15, lineHeight: 24,
      ariaLabel: "Recorded code", padding: { top: 18 }, tabSize: 2,
    });
    editor.current = instance;
    return () => {
      instance.dispose();
      editor.current = null;
    };
  }, []);
  useEffect(() => {
    const model = editor.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, languageId(language));
  }, [language]);
  useEffect(() => {
    const instance = editor.current;
    const model = instance?.getModel();
    if (!instance || !model || model.getValue() === code) return;
    const before = model.getValue();
    let offset = 0;
    while (offset < before.length && before[offset] === code[offset]) offset++;
    model.setValue(code);
    instance.revealLineInCenterIfOutsideViewport(model.getPositionAt(offset).lineNumber);
  }, [code]);
  return <div ref={container} className="h-[clamp(340px,58dvh,900px)] lg:h-[clamp(420px,calc(100dvh-375px),1120px)] w-full" />;
}
