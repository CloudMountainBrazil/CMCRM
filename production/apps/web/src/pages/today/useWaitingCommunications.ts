import { useEffect, useState } from "react";
import { listCommunications, type CommunicationDto } from "../../api/communications.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Painel "Aguardando resposta" (doc 12 §3 Fase 2) — o módulo `communications` já existe real
 * desde a Fase 5 do Gate F, mas `TodayPage` nunca foi religada a ele (achado real desta
 * fase, registrado na seção 6 do doc 12). Reaproveita `GET /communications?status=
 * aguardando_humano`, sem endpoint novo.
 */
export function useWaitingCommunications() {
  const [communications, setCommunications] = useState<CommunicationDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listCommunications({ status: "aguardando_humano" }).then((result) => {
      if (!cancelled) setCommunications(result);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return { communications: communications ?? [], loading: communications === null };
}
