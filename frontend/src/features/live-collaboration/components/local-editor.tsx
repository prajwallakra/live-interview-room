"use client";

import type { SaveState } from "@/features/candidate-joining/types/room.types";
import { languages, languageId } from "../utils/languages";
import dynamic from "next/dynamic";
import type { Socket } from "socket.io-client";
import { memo, useState } from "react";

const CollaborativeEditor = dynamic(() => import("./collaborative-editor"), {
  ssr: false,
  loading: ({ error, retry }) => (
    <div role="status" className="p-6 text-slate-300">
      {error ? <button onClick={retry}>Editor unavailable. Retry</button> : "Loading editor…"}
    </div>
  ),
});

export const LocalEditor = memo(function LocalEditor({
  language,
  socket,
  canChangeLanguage,
  readOnly,
  save,
}: {
  language: string;
  socket: Socket;
  canChangeLanguage: boolean;
  readOnly: boolean;
  save: SaveState | undefined;
}) {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const label = languageId(language) === "plaintext" ? "Plain text" : language;
  function changeLanguage(next: string) {
    if (!socket.connected || pending || readOnly || !canChangeLanguage) return;
    setPending(true);
    setError("");
    socket
      .timeout(5000)
      .emit(
        "workspace:language",
        { language: next },
        (err: Error | null, result: { ok: boolean; error?: string }) => {
          setPending(false);
          if (err || !result?.ok)
            setError(
              result?.error === "rate_limited"
                ? "Wait a few seconds before changing the language again."
                : "Could not confirm the language change. Please retry.",
            );
        },
      );
  }
  return (
    <section
      aria-label="Shared code editor"
      className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#1e1e1e] text-slate-100 shadow-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-slate-900 px-5 py-4">
        <div>
          <h2 className="font-semibold">Shared editor</h2>
        </div>
        {canChangeLanguage ? (
          <label className="flex items-center gap-2 text-sm text-slate-300">
            Language
            <select
              aria-label="Programming language"
              className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-slate-50"
              value={language}
              disabled={pending || readOnly}
              onChange={(e) => changeLanguage(e.target.value)}
            >
              {label === "Plain text" && (
                <option value={language} disabled>
                  Plain text
                </option>
              )}
              {Object.keys(languages).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
        ) : (
          <span aria-live="polite" className="rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-200">
            {label}
          </span>
        )}
        <button
          className="rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide editor" : "Show editor"}
        </button>
      </header>
      {error && (
        <p className="px-5 pt-3 text-sm text-rose-200" role="alert">
          {error}
        </p>
      )}
      {open && <CollaborativeEditor language={language} socket={socket} />}
      <p
        role="status"
        className={
          "bg-slate-900 px-5 py-3 text-xs " + (save === "retrying" ? "text-amber-200" : "text-slate-300")
        }
      >
        {save === "retrying"
          ? "Save failed. Retrying automatically. Keep a copy of your changes."
          : save === "saved"
            ? "Server changes saved"
            : save === "pending"
              ? "Saving server changes…"
              : "Checking save status…"}
      </p>
    </section>
  );
});
