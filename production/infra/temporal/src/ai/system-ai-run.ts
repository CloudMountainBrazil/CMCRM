/**
 * Linha de `ai_runs` das atividades de SISTEMA do worker (embeddings, edital, transcrição,
 * briefing) — contrato f4-cmcrm-r6i (11/11/2026).
 *
 * Todas essas atividades chamam o `ai-proxy` do CMSaaS por `opcoesDoGateway()`, que LANÇA sem a
 * chave da instalação: não existe caminho com credencial própria do cliente. O `cost_usd` gravado
 * é o `custoCobradoUsd` (= `billed_cost_usd` do proxy), portanto `pricing_source = proxy`. Com
 * `catalog` o cartão de billing (`ai-billing-card.service.ts`) somava a mesma chamada em
 * `ownKeyEstimated` E em `platformBilled` — a contagem dupla do INT-008.
 */
export const PRICING_SOURCE_PROXY = "proxy" as const;

export interface SystemAiRunRowParams {
  task: string;
  targetType: string | null;
  targetId: string | null;
  provider: string;
  model: string;
  tokensInput?: number;
  tokensOutput?: number;
  tokensCachedInput?: number;
  costUsd: number;
  /** IAcache (D17): a chamada saiu pelo provedor direto — a linha nasce `origin = offline`, `pricing_source = offline` (custo estimado, ainda não bilhetado). */
  offline?: boolean;
  summary: Record<string, unknown>;
}

export function buildSystemAiRunRow(organizationId: string, params: SystemAiRunRowParams, finishedAt: string) {
  return {
    organization_id: organizationId,
    agent_key: `sistema:${params.task}`,
    trigger_type: "sistema",
    mode: "real",
    target_type: params.targetType,
    target_id: params.targetId,
    status: "concluido",
    input_snapshot: JSON.stringify({ task: params.task, targetType: params.targetType, targetId: params.targetId }),
    output: JSON.stringify(params.summary),
    tokens_input: params.tokensInput ?? 0,
    tokens_output: params.tokensOutput ?? 0,
    tokens_cached_input: params.tokensCachedInput ?? 0,
    cost_usd: String(params.costUsd),
    provider: params.provider,
    model: params.model,
    pricing_source: params.offline ? "offline" : PRICING_SOURCE_PROXY,
    origin: params.offline ? "offline" : "proxy",
    finished_at: finishedAt,
  };
}
