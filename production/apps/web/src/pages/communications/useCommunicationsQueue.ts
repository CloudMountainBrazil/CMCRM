import { useEffect, useState } from "react";
import { listCommunications, type CommunicationDto } from "../../api/communications.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Fase 5 (doc 10 §3): fila real de Comunicações, mesmo padrão de polling real de
 * `useMyDayTasks` (Fase 4, doc 06 §3.2 "estados de job consultados por API/SSE") — mensagem
 * inbound processada pelo Temporal aparece aqui sem reload, dentro de até 15s.
 */
export function useCommunicationsQueue() {
  const [data, setData] = useState<CommunicationDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listCommunications().then((result) => {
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
