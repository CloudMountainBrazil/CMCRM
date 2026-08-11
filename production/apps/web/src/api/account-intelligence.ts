import { apiGet, apiPost } from "./client.js";

export interface AccountInfluenceEntry {
  name: string;
  role?: string;
  influenceLevel: "alto" | "medio" | "baixo";
  evidence: string;
}

/**
 * `influenceMap`/`sowEstimate`/`purchasingPower` podem estar ausentes: o runtime de agentes
 * permite o modelo responder em texto livre (só `summary`) quando decide que não há dado
 * real suficiente para a análise estruturada — mesmo caminho honesto já usado pelos outros
 * 7 agentes (doc 12 §3 Fase 16, achado real de validação).
 */
export interface AccountIntelligenceOutput {
  summary: string;
  influenceMap?: AccountInfluenceEntry[];
  sowEstimate?: string;
  purchasingPower?: "alto" | "medio" | "baixo";
}

export interface AccountIntelligenceRunDto {
  id: string;
  triggerType: string;
  status: string;
  output: AccountIntelligenceOutput | null;
  evidence: string | null;
  confidence: string | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface EnrichAccountIntelligenceResult {
  runId: string;
  contactsUpserted: number;
  contactsError: string | null;
}

/**
 * Cliente real de inteligência de conta (doc 12 §3 Fase 16) — `enrichAccountIntelligence`
 * dispara o fluxo real (contatos via Econodata + síntese de IA); o chamador faz polling em
 * `getAccountIntelligence` até `status` sair de `'em_execucao'` (mesmo padrão de `ai.ts`).
 */
export function getAccountIntelligence(
  companyId: string,
): Promise<AccountIntelligenceRunDto | null> {
  return apiGet(`/companies/${companyId}/account-intelligence`);
}

export function enrichAccountIntelligence(
  companyId: string,
): Promise<EnrichAccountIntelligenceResult> {
  return apiPost(`/companies/${companyId}/account-intelligence/enrich`, {});
}
