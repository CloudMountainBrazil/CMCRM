import { useEffect, useState } from "react";
import { getMyDayTasks, type MyDayTasksDto } from "../../api/tasks.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Polling real (doc 06 §3.2: "estados de job consultados por API/SSE", nunca WebSocket
 * ad-hoc) — completar uma tarefa em `/app/tasks` reflete aqui sem reload: este hook refaz
 * `GET /tasks/me/day` a cada 15s, e o próprio painel chama `refetch()` direto após concluir
 * uma tarefa por aqui, sem esperar o próximo tick.
 */
export function useMyDayTasks() {
  const [data, setData] = useState<MyDayTasksDto | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getMyDayTasks().then((result) => {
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
