import { useState } from "react";
import { noDates } from "../hooks/use-interviews";
import type { DateFilter } from "../types/interview.types";

export function DateRange({ value, apply }: { value: DateFilter; apply: (dates: DateFilter) => void }) {
  const [draft, setDraft] = useState(value);
  const field =
    "mt-1.5 block min-h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 focus:border-blue-600";
  return (
    <form
      aria-label="Filter by date"
      className="mb-5 mt-0! grid grid-cols-2 items-end gap-3! rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-[1fr_1fr_1fr_auto_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        apply(draft);
      }}
    >
      <label className="col-span-2 md:col-span-1 min-w-0 text-xs text-slate-600">
        Date type
        <select
          className={field}
          value={draft.dateField}
          onChange={(e) => setDraft({ ...draft, dateField: e.target.value as DateFilter["dateField"] })}
        >
          <option value="createdAt">Created date</option>
          <option value="scheduledAt">Scheduled date</option>
        </select>
      </label>
      <label className="min-w-0 text-xs text-slate-600">
        From
        <input
          className={field}
          type="date"
          value={draft.from}
          max={draft.to || "9999-12-31"}
          onChange={(e) => setDraft({ ...draft, from: e.target.value })}
        />
      </label>
      <label className="min-w-0 text-xs text-slate-600">
        To
        <input
          className={field}
          type="date"
          min={draft.from}
          max="9999-12-31"
          value={draft.to}
          onChange={(e) => setDraft({ ...draft, to: e.target.value })}
        />
      </label>
      <button
        className="min-h-10 rounded-lg bg-blue-50 px-5 text-sm font-semibold text-blue-700 hover:bg-blue-100"
        disabled={!draft.from && !draft.to}
      >
        Apply dates
      </button>
      <button
        type="button"
        className="min-h-10 px-3 text-sm font-semibold text-slate-600 hover:text-blue-700"
        onClick={() => {
          setDraft(noDates);
          apply(noDates);
        }}
      >
        Clear
      </button>
    </form>
  );
}
