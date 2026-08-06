import { apiGet, apiPost } from "./client.js";

export interface AiGovernanceStatusDto {
  ia_kb_enabled: boolean;
  plan_name: string | null;
  license_status: string | null;
  // Fase 14 (doc 10 §3): forma real confirmada contra o CMSaaS ao vivo (`saasmanager-01`,
  // inst_bed57121b7635e0c) — a forma assumida na Fase 12 (`cycle_end`/`markup_percent_at_close`/
  // `real_cost_usd`/`billed_cost_usd`/`call_count`/`status`) nunca bateu com o contrato real do
  // CMSaaS, só não tinha sido pega porque os testes daquela fase não chegaram a exercitar um
  // ciclo com chamada real feita (`billing_cycle` só existia como `null`/vazio até aqui).
  billing_cycle: {
    cycle_start: string;
    next_due_date: string;
    markup_percent: number;
    billing_due_day: number;
    cycle_call_count: number;
    cycle_billed_cost_usd: number;
  } | null;
  last_heartbeat_at: string | null;
}

export interface AiProxyTestResultDto {
  text: string;
  billed_cost_usd: number;
}

export function getAiGovernanceStatus(): Promise<AiGovernanceStatusDto> {
  return apiGet("/billing/ai-governance");
}

/** Fase 12 (doc 10 §3): ação real com custo real, restrita a `OrgAdminGuard` no backend. */
export function runAiProxyTest(prompt: string): Promise<AiProxyTestResultDto> {
  return apiPost("/billing/ai-proxy-test", { prompt });
}
