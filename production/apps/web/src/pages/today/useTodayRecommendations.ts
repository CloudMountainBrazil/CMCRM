import { useEffect, useState } from "react";
import { decideApprovalItem } from "../../api/approvals.js";
import { getTodayRecommendations, type TodayRecommendationDto } from "../../api/today.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Fila real de "Recomendações" (doc 12 §3 Fase 2) — religa `GET /today/recommendations`
 * (approvals categoria 'ia', Fase 10 do Gate F). `decide()` chama a decisão real
 * (`PATCH /approvals/:id/items/:itemId`) e refaz a busca — o efeito real (ex. criar tarefa)
 * roda no backend, não é simulado aqui.
 */
export function useTodayRecommendations() {
  const [data, setData] = useState<TodayRecommendationDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getTodayRecommendations().then((result) => {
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

  async function decide(approvalId: string, itemId: string, decision: "aprovado" | "rejeitado") {
    await decideApprovalItem(approvalId, itemId, decision);
    setGeneration((g) => g + 1);
  }

  return { recommendations: data ?? [], loading: data === null, decide };
}
