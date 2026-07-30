import { useEffect, useState } from "react";
import { Button, MeterTile, SkeletonStack, StatTile } from "design-system";
import type { TodayMetrics } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { formatCurrencyBRLPrecise } from "./format";
import { useAdminData } from "./useAdminData";

/**
 * O cenário real "orcamento-ia-atingido" (doc 05 §13 "limite") não pode ser
 * combinado com `?scenario=usuario-gestor` — cada cenário substitui a
 * sessão inteira, e aquele não toca `session` (fica com o usuário padrão,
 * sem `canManageTeam`), o que faria o guard de `/app/admin/*` redirecionar
 * antes mesmo da página renderizar. Mesma disciplina de `?integrationError=1`
 * (Fase 11, item 58) e `?processError=1` (Fase 10, item 51): mecanismo
 * local só para alcançar visualmente este estado sem depender do sistema
 * de cenários, sem inventar um novo campo de dado (o cálculo abaixo é
 * idêntico ao `apply()` do cenário real, `scenarios/definitions.ts`).
 */
function readAiLimitReachedFlag(): boolean {
  return new URLSearchParams(window.location.search).get("aiLimitReached") === "1";
}

/**
 * IA → Visão geral (Fase 12, `/app/admin/ai`, doc 07 §2.17: "IA → Visão
 * geral ganha detalhamento de custo por execução/agente e uma projeção do
 * gasto até o fim do mês, não só percentual da franquia"). O wireframe
 * (`design/administracao-setup-v1.html`, seção `ia-visao`) mostra 4
 * cartões de KPI no topo (Agentes ativos/Taxa de aprovação/Handoffs 7
 * dias/Consumo do mês); "Handoffs" foi descartado aqui — o dataset real
 * hoje tem só 1 comunicação com handoff (`fixtures/communications.ts`),
 * insuficiente para sustentar um recorte "7 dias" sem inventar número.
 * Os outros 3 usam dado real: agentes com `status: "publicado"`
 * (`useAdminData`), taxa de aprovação de `TodayMetrics` (mesmo dado da
 * Meu Dia) e consumo derivado de `AIBudget.used/limit`.
 */
export function AdminAIOverviewPage() {
  const data = useAdminData();
  const { showToast } = useToast();
  const [todayMetrics, setTodayMetrics] = useState<TodayMetrics | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/today-metrics")
      .then((response) => response.json() as Promise<TodayMetrics>)
      .then((metrics) => {
        if (!cancelled) setTodayMetrics(metrics);
      });
    return () => {
      cancelled = true;
    };
  }, [data.agents]);

  if (data.loading || !data.aiBudget || !todayMetrics) {
    return (
      <AdminLayout active="ia-visao" title="Inteligência Artificial · Visão geral">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const { agentMonthlyCosts, agents, subscription } = data;
  const aiBudget = readAiLimitReachedFlag()
    ? { ...data.aiBudget, used: data.aiBudget.limit, projected: Math.round(data.aiBudget.limit * 1.15), limitReached: true }
    : data.aiBudget;
  const activeAgents = agents.filter((agent) => agent.status === "publicado").length;
  const consumptionPct = Math.round((aiBudget.used / aiBudget.limit) * 100);
  const withinBudget = aiBudget.projected <= aiBudget.limit;

  return (
    <AdminLayout active="ia-visao" title="Inteligência Artificial · Visão geral">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Agentes ativos" value={String(activeAgents)} />
        <StatTile label="Taxa de aprovação das recomendações de IA" value={`${todayMetrics.aiRecommendationApprovalRate.value}%`} />
        <MeterTile
          label="Consumo do mês"
          valueLabel={`${consumptionPct}% da franquia`}
          pct={consumptionPct}
          caption={`${formatCurrencyBRLPrecise(aiBudget.used)} de ${formatCurrencyBRLPrecise(aiBudget.limit)}`}
        />
      </div>

      {aiBudget.limitReached ? (
        <div className="rounded-ds border border-danger bg-danger-bg px-4 py-3">
          <p className="font-sans text-xs font-semibold text-danger">Limite mensal de IA atingido</p>
          <p className="mt-0.5 font-sans text-xs text-danger">
            A franquia de {formatCurrencyBRLPrecise(aiBudget.limit)}/mês do plano {subscription?.plan ?? "atual"} foi consumida
            integralmente. Novas execuções continuam disponíveis, mas o consumo excedente pode gerar cobrança adicional — fale com o
            time financeiro ou aumente a franquia no CMSaaS.
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <h4 className="font-sans text-xs font-semibold text-text">Custo de IA — projeção de fatura do mês</h4>

        <div className="flex items-center justify-between gap-2">
          <span className="font-sans text-xs text-text-muted">
            Gasto até agora ({aiBudget.daysElapsed} de {aiBudget.daysInMonth} dias)
          </span>
          <span className="font-sans text-lg font-semibold text-text">{formatCurrencyBRLPrecise(aiBudget.used)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-sans text-xs text-text-muted">Projeção para o fim do mês, no ritmo atual</span>
          <span className={`font-sans text-lg font-semibold ${withinBudget ? "text-accent" : "text-danger"}`}>
            ≈ {formatCurrencyBRLPrecise(aiBudget.projected)}
          </span>
        </div>
        <p className="font-sans text-[11px] text-text-muted">
          Franquia do plano {subscription?.plan ?? "atual"}: {formatCurrencyBRLPrecise(aiBudget.limit)}/mês — projeção{" "}
          {withinBudget ? "dentro da franquia, sem excedente previsto." : "acima da franquia — excedente previsto até o fim do mês."}
        </p>

        <div className="overflow-x-auto rounded-ds border border-border">
          <table className="w-full border-collapse font-sans text-xs">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase text-text-muted">
                <th className="px-3 py-2">Agente</th>
                <th className="px-3 py-2">Execuções (mês)</th>
                <th className="px-3 py-2">Custo (mês)</th>
              </tr>
            </thead>
            <tbody>
              {agentMonthlyCosts.map((row) => (
                <tr key={row.agentId} className="border-b border-border last:border-b-0">
                  <td className="px-3 py-2 font-medium text-text">
                    {agents.find((agent) => agent.id === row.agentId)?.name ?? row.agentId}
                  </td>
                  <td className="px-3 py-2 text-text-muted">{row.executions.toLocaleString("pt-BR")}</td>
                  <td className="px-3 py-2 text-text-muted">{formatCurrencyBRLPrecise(row.costBRL)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => showToast("Alertas de consumo (70/90/100%) fora do escopo deste protótipo.")}>
            Configurar alertas (70/90/100%)
          </Button>
        </div>
      </div>
    </AdminLayout>
  );
}
