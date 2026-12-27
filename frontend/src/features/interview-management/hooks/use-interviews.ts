import { useEffect, useState } from "react";
import { interviewApi } from "../services/interview.api";
import type { Filter, InterviewPage, DateFilter } from "../types/interview.types";

export const noDates: DateFilter = { dateField: "createdAt", from: "", to: "" };

export function useInterviews() {
  const [query, setQuery] = useState<{ page: number; status: Filter; dates: DateFilter }>({
    page: 1,
    status: "all",
    dates: noDates,
  });
  const [data, setData] = useState<InterviewPage>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    interviewApi
      .list(query.page, query.status, query.dates, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query]);
  function load(status: Filter, page = 1, dates = query.dates) {
    setError(false);
    setLoading(true);
    setQuery({ status, page, dates });
  }
  return { data, error, loading, load, ...query };
}
