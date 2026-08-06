import { apiGet, apiPost } from "./client.js";

export interface AiGovernanceStatusDto {
  ia_kb_enabled: boolean;
  plan_name: string | null;
  license_status: string | null;
  billing_cycle: {
    cycle_start: string;
    cycle_end: string;
    markup_percent_at_close: string;
    real_cost_usd: string;
    billed_cost_usd: string;
    call_count: number;
    status: string;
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
