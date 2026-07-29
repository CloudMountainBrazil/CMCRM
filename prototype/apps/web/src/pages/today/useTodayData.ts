import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getActiveScenarioId,
  subscribeToScenarioChanges,
  type AIAvailability,
  type Communication,
  type Company,
  type Integration,
  type Lead,
  type Meeting,
  type Opportunity,
  type Recommendation,
  type Task,
  type TodayMetrics,
} from "mock-data";

export interface TodayData {
  tasks: Task[];
  recommendations: Recommendation[];
  meetings: Meeting[];
  communications: Communication[];
  companies: Company[];
  opportunities: Opportunity[];
  integrations: Integration[];
  leads: Lead[];
  aiAvailability: AIAvailability;
  metrics: TodayMetrics;
  /** true enquanto os dados carregados não correspondem ao cenário ativo — o estado "carregando" de doc 05 §13. */
  loading: boolean;
}

interface TodayFetchedData extends Omit<TodayData, "loading"> {
  /** Cenário a que os dados abaixo correspondem — `null` antes da 1ª resposta chegar. */
  scenarioId: string | null;
}

const EMPTY_METRICS: TodayMetrics = {
  pipelineOwned: { value: 0, currency: "BRL", trend: "positivo", sparkline: [] },
  avgResponseTimeHours: { value: 0, trend: "positivo", sparkline: [] },
  aiRecommendationApprovalRate: { value: 0, trend: "positivo", sparkline: [] },
  stakeholderCoverage: { coveredCount: 0, totalCount: 0 },
};

function useActiveScenarioId() {
  return useSyncExternalStore(subscribeToScenarioChanges, getActiveScenarioId);
}

/**
 * Dados de Meu Dia (Fase 6), refeitos a cada troca de cenário. Diferente de
 * `useShellData` (App Shell, Fase 4), `loading` volta a `true` em toda troca
 * de cenário, não só na carga inicial — é o que torna o estado "carregando"
 * (doc 05 §13) reproduzível ao trocar de cenário pelo overlay dev ou por
 * deep-link. Também aceita `?todayDelay=<ms>` para segurar esse estado por
 * um tempo determinístico (usado pelo Playwright para capturar screenshot).
 */
export function useTodayData(): TodayData {
  const activeScenarioId = useActiveScenarioId();
  const [data, setData] = useState<TodayFetchedData>({
    scenarioId: null,
    tasks: [],
    recommendations: [],
    meetings: [],
    communications: [],
    companies: [],
    opportunities: [],
    integrations: [],
    leads: [],
    aiAvailability: { available: true },
    metrics: EMPTY_METRICS,
  });

  useEffect(() => {
    let cancelled = false;
    // Atraso artificial só para teste/demonstração do estado "carregando"
    // (doc 05 §13), acionado por `?todayDelay=<ms>` — mesmo espírito do
    // `?scenario=`, mas fora do motor de cenários porque "carregando" é
    // estado transitório de UI, não uma variação de dados (mesmo raciocínio
    // do cenário "mobile", resolvido por emulação de viewport no Playwright,
    // não pelo motor de cenários). Interceptar a resposta do MSW por rede no
    // Playwright (`page.route`) não é confiável: o service worker do MSW
    // responde ao `fetch` da página sem gerar uma requisição de rede real
    // que o CDP consiga interceptar a tempo — achado real da validação
    // desta fase. `Number.parseInt` ausente/inválido vira 0 (sem atraso).
    const testDelayMs =
      Number.parseInt(new URLSearchParams(window.location.search).get("todayDelay") ?? "", 10) || 0;
    const delay =
      testDelayMs > 0
        ? new Promise((resolve) => setTimeout(resolve, testDelayMs))
        : Promise.resolve();
    delay.then(() =>
      Promise.all([
        fetch("/api/tasks").then((response) => response.json() as Promise<Task[]>),
        fetch("/api/recommendations").then(
          (response) => response.json() as Promise<Recommendation[]>,
        ),
        fetch("/api/meetings").then((response) => response.json() as Promise<Meeting[]>),
        fetch("/api/communications").then(
          (response) => response.json() as Promise<Communication[]>,
        ),
        fetch("/api/companies").then((response) => response.json() as Promise<Company[]>),
        fetch("/api/opportunities").then((response) => response.json() as Promise<Opportunity[]>),
        fetch("/api/integrations").then((response) => response.json() as Promise<Integration[]>),
        fetch("/api/leads").then((response) => response.json() as Promise<Lead[]>),
        fetch("/api/ai/availability").then(
          (response) => response.json() as Promise<AIAvailability>,
        ),
        fetch("/api/today-metrics").then((response) => response.json() as Promise<TodayMetrics>),
      ]).then(
        ([
          tasks,
          recommendations,
          meetings,
          communications,
          companies,
          opportunities,
          integrations,
          leads,
          aiAvailability,
          metrics,
        ]) => {
          if (cancelled) return;
          setData({
            scenarioId: activeScenarioId,
            tasks,
            recommendations,
            meetings,
            communications,
            companies,
            opportunities,
            integrations,
            leads,
            aiAvailability,
            metrics,
          });
        },
      ),
    );
    return () => {
      cancelled = true;
    };
  }, [activeScenarioId]);

  // `data` fica "atrasado" em relação a `activeScenarioId` entre o momento em
  // que o cenário muda e a resposta do novo fetch chegar — derivar
  // `loading` dessa comparação (em vez de um `setLoading` síncrono no corpo
  // do efeito) evita o cascading render que a regra `set-state-in-effect`
  // do React Compiler aponta, no mesmo espírito de `useShellData`
  // (`loading: data.organization === null`).
  return {
    tasks: data.tasks,
    recommendations: data.recommendations,
    meetings: data.meetings,
    communications: data.communications,
    companies: data.companies,
    opportunities: data.opportunities,
    integrations: data.integrations,
    leads: data.leads,
    aiAvailability: data.aiAvailability,
    metrics: data.metrics,
    loading: data.scenarioId !== activeScenarioId,
  };
}
