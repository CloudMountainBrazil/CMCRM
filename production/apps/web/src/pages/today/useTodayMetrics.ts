import { useEffect, useState } from "react";
import { getTodayMetrics, type TodayMetricsDto } from "../../api/today.js";

const POLL_INTERVAL_MS = 30_000;

/** 4 KPIs reais de Meu Dia (doc 12 §3 Fase 2) — mesmo padrão de polling real de `useMyDayTasks`. */
export function useTodayMetrics() {
  const [data, setData] = useState<TodayMetricsDto | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getTodayMetrics().then((result) => {
      if (!cancelled) setData(result);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return { data, loading: data === null, refetch: () => setGeneration((g) => g + 1) };
}
