import { useEffect, useState } from "react";
import { listLeads, type LeadDto } from "../../api/leads.js";

const POLL_INTERVAL_MS = 30_000;

/**
 * 4º quadrante "Revisões pendentes" (doc 12 §3 Fase 2) — leads com associação ambígua
 * (`leads.ambiguousMatches`, dado real já religado desde o Gate F). Reaproveita
 * `GET /leads` (já escopado por perfil) e filtra no cliente — sem endpoint novo, mesmo
 * espírito de reuso do resto desta fase.
 */
export function useTodayReviews() {
  const [leads, setLeads] = useState<LeadDto[] | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listLeads().then((result) => {
      if (!cancelled) setLeads(result);
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const ambiguousLeads = (leads ?? []).filter((lead) => lead.ambiguousMatches.length > 0);
  return { ambiguousLeads, loading: leads === null };
}
