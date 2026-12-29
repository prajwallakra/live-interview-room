import { useState } from "react";
import { Icon } from "@/shared/components/icon";
import { interviewApi } from "../services/interview.api";

type Props = {
  text?: string;
  description?: string;
  live?: boolean;
  edit?: {
    id: string;
    editing: boolean;
    setEditing: (editing: boolean) => void;
    saved: (text: string) => void;
  };
};

export function ProblemStatement({ text, description, edit, live }: Props) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function save() {
    if (!edit || saving || !draft.trim() || draft.length > 10000) return;
    setSaving(true);
    setError("");
    try {
      const result = await interviewApi.updateProblem(edit.id, draft);
      edit.saved(result.problemStatement);
      edit.setEditing(false);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the problem statement.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Problem statement" className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${live ? "lg:flex lg:flex-col lg:self-stretch" : "sm:p-6"}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-3 font-semibold">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-700">
            <Icon name="code" />
          </span>
          Problem statement
        </h2>
        {edit && !edit.editing && (
          <button type="button" title="Edit problem statement" aria-label="Edit problem statement"
            className="grid size-10 shrink-0 place-items-center rounded-xl text-blue-700 hover:bg-blue-50"
            onClick={() => { setDraft(text ?? ""); setSaved(false); setError(""); edit.setEditing(true); }}>
            <Icon name="pencil" />
          </button>
        )}
      </div>
      {edit?.editing ? (
        <form className="mt-4 gap-3" onSubmit={e => { e.preventDefault(); void save(); }}>
          <textarea autoFocus aria-label="Problem statement" maxLength={10000} required rows={10}
            className="w-full resize-y rounded-xl border border-slate-300 p-4 leading-7 outline-blue-600"
            value={draft} readOnly={saving} onChange={e => { setDraft(e.target.value); setError(""); }} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-slate-600">{draft.length.toLocaleString("en-US")} / 10,000 characters</span>
            <div className="flex gap-3">
              <button type="button" disabled={saving} onClick={() => edit.setEditing(false)}
                className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-slate-100">Cancel</button>
              <button disabled={saving || !draft.trim() || draft.length > 10000}
                className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800">
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
          {!draft.trim() && <p className="text-sm text-rose-700">Enter a problem statement.</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        </form>
      ) : (
        <>
          <p tabIndex={0} className={`mt-4 overflow-auto overscroll-contain pr-2 leading-7 whitespace-pre-wrap wrap-anywhere text-slate-700 ${live ? "max-h-[45dvh] lg:max-h-[clamp(410px,calc(100dvh-310px),1100px)]" : "max-h-[50dvh]"}`}>
            {text || "No problem statement was saved for this interview."}
          </p>
          {saved && edit && <p className="mt-3 text-sm text-emerald-800" role="status">Problem statement saved.</p>}
        </>
      )}
      {description && <p className="mt-4 border-t border-slate-100 pt-4 text-sm whitespace-pre-wrap wrap-anywhere text-slate-600">{description}</p>}
    </section>
  );
}
