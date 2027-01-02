import { apiGet, apiPatch, apiPost } from "./client.js";

export type AgentKey =
  | "assistente-comercial"
  | "comunicacao"
  | "reunioes"
  | "inteligencia-oportunidade"
  | "qualidade-crm"
  | "gestor-comercial"
  | "inteligencia-conta"
  | "analise-ia"
  | "copiloto";
export type AutonomyLevel =
  | "automatico_informativo"
  | "pacote_aprovacao"
  | "aprovacao_antes_envio"
  | "sempre_humana"
  | "n5_opcional";
export type AgentTargetType = "lead" | "opportunity" | "company" | "none";
/** `teste_real` (CMCRM-051): chama o modelo e as tools de verdade, mas nunca enfileira aprovação nem escreve efeito no CRM — modo intermediário entre `dry_run` (nem chama o provedor) e `real` (efeito real). */
export type AgentRunMode = "real" | "dry_run" | "teste_real";
export type AiProviderKey = "openai" | "anthropic";

/** Fase 2 (doc 14 §2) — estado real de verificação de cada adaptador de provedor. */
export interface ProviderVerificationDto {
  verified: boolean;
  verifiedAt: string | null;
  note: string;
}

export interface AgentDto {
  key: AgentKey;
  name: string;
  description: string;
  targetTypes: AgentTargetType[];
  skills: string[];
  tools: string[];
  baselineAutonomy: AutonomyLevel;
  baselineActionLabel: string;
  realExecutionSupport: "full" | "read_only" | "catalog_only";
  enabled: boolean;
  autonomyLevel: AutonomyLevel;
  hasOverride: boolean;
}

export interface OrgAiSettingsDto {
  aiEnabled: boolean;
  monthlyBudgetUsd: number;
  /** Limite opcional em reais; `null` = sem limite em reais. */
  monthlyBudgetBrl?: number | null;
  /** CRM-Q3 (b): análises automáticas de IA por usuário em 24h (0 = automático desligado). */
  autoAnalysisPerUserDaily: number;
  /** O padrão de fábrica, mostrado na tela para o Administrador saber a que voltar. */
  autoAnalysisPerUserDailyDefault: number;
  currentMonthUsageUsd: number;
  currentMonthKey: string;
  providerVerification: Record<AiProviderKey, ProviderVerificationDto>;
  // Fase 4 do doc 14 (D11/D17): `platformKeyConfigured` e `activeSource` saíram do retorno real
  // de `getOrgSettings` — a IA passou a ser sempre fornecida pelo CMSaaS, e qual chave ele usa
  // por baixo (o pool dele ou a própria da instalação) deixou de ser uma pergunta que o CMCRM
  // responde. Nenhuma tela lia estes dois campos.
}

export interface AiRunDto {
  id: string;
  agentKey: string;
  triggerType: string;
  mode: AgentRunMode;
  targetType: string | null;
  targetId: string | null;
  /** Nome do alvo (oportunidade, empresa, lead) lido pelo servidor; `null` = removido ou fora do alcance. */
  targetName?: string | null;
  status: string;
  inputSnapshot: unknown;
  output: Record<string, unknown> | null;
  evidence: string | null;
  confidence: string | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  costUsd: string | null;
  relatedApprovalId: string | null;
  errorMessage: string | null;
  createdByUserId: string | null;
  createdByName?: string | null;
  startedAt: string;
  finishedAt: string | null;
  createdAt: string;
}

export interface KnowledgeEntryDto {
  id: string;
  title: string;
  content: string;
  tags: string[];
  source: string | null;
  createdByUserId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryEntryDto {
  id: string;
  scopeType: string;
  scopeId: string | null;
  content: string;
  source: string;
  evidence: string | null;
  confidence: string | null;
  validUntil: string | null;
  version: number;
  supersededBy: string | null;
  archivedAt: string | null;
  createdByUserId: string | null;
  createdAt: string;
}

/**
 * Cliente real do runtime de IA (Fase 10, doc 10 §3) — as 8 rotas antes `StubPage` (doc 09
 * §2) consomem este arquivo. `runAgent` dispara a execução real (LLM real via Activity do
 * Temporal); o chamador faz polling em `getAiRun` até `status` sair de `'em_execucao'`
 * (mesmo padrão de `documents-and-meetings`, Fase 6).
 */
export function getOrgAiSettings(): Promise<OrgAiSettingsDto> {
  return apiGet("/ai/org-settings");
}

/**
 * Os campos de chave (`byoProvider`/`byoApiKey`/`clearByoKey`) SAIRAM daqui. Eles nunca
 * existiram em `UpdateOrgAiSettingsDto` depois da decisao D01 (uma credencial por provedor,
 * via `POST /ai/credentials/:provider`), e como a API roda com `forbidNonWhitelisted: true`,
 * manda-los devolvia 400 — era o defeito real por tras de "Salvar chave" e "Remover" na tela
 * de Credenciais de IA, que esta versao substitui pela tela de Consumo de IA.
 */
export function updateOrgAiSettings(patch: {
  aiEnabled?: boolean;
  monthlyBudgetUsd?: number;
  monthlyBudgetBrl?: number | null;
  autoAnalysisPerUserDaily?: number;
}): Promise<OrgAiSettingsDto> {
  return apiPatch("/ai/org-settings", patch);
}

export function listAgents(): Promise<AgentDto[]> {
  return apiGet("/ai/agents");
}

export function updateAgentSettings(
  agentKey: string,
  patch: { enabled?: boolean; autonomyLevel?: AutonomyLevel },
): Promise<AgentDto[]> {
  return apiPatch(`/ai/agents/${agentKey}/settings`, patch);
}

export function runAgent(
  agentKey: string,
  payload: { targetType?: AgentTargetType; targetId?: string; mode?: AgentRunMode },
): Promise<{ runId: string }> {
  return apiPost(`/ai/agents/${agentKey}/run`, payload);
}

export function listAiRuns(
  filter: { agentKey?: string; targetType?: string; targetId?: string } = {},
): Promise<AiRunDto[]> {
  const params = new URLSearchParams();
  if (filter.agentKey) params.set("agentKey", filter.agentKey);
  if (filter.targetType) params.set("targetType", filter.targetType);
  if (filter.targetId) params.set("targetId", filter.targetId);
  const query = params.toString();
  return apiGet(`/ai-runs${query ? "?" + query : ""}`);
}

export function getAiRun(id: string): Promise<AiRunDto> {
  return apiGet(`/ai-runs/${id}`);
}

export function listKnowledgeEntries(includeArchived = false): Promise<KnowledgeEntryDto[]> {
  return apiGet(`/ai-knowledge${includeArchived ? "?includeArchived=true" : ""}`);
}

export function createKnowledgeEntry(
  payload: {
    title: string;
    content: string;
    tags?: string[];
    source?: string;
  },
  chave?: string,
): Promise<KnowledgeEntryDto> {
  return apiPost("/ai-knowledge", payload, chave);
}

export function updateKnowledgeEntry(
  id: string,
  payload: {
    title?: string;
    content?: string;
    tags?: string[];
    /** CRM-CNPJ — `null` apaga a fonte; omitido = não mexe. */
    source?: string | null;
    archived?: boolean;
  },
): Promise<KnowledgeEntryDto> {
  return apiPatch(`/ai-knowledge/${id}`, payload);
}

export function listMemoryEntries(
  filter: { scopeType?: string; scopeId?: string } = {},
): Promise<MemoryEntryDto[]> {
  const params = new URLSearchParams();
  if (filter.scopeType) params.set("scopeType", filter.scopeType);
  if (filter.scopeId) params.set("scopeId", filter.scopeId);
  const query = params.toString();
  return apiGet(`/ai-memory${query ? "?" + query : ""}`);
}

export function archiveMemoryEntry(id: string): Promise<MemoryEntryDto> {
  return apiPatch(`/ai-memory/${id}/archive`, {});
}

export function createMemoryEntry(
  input: {
    scopeType: "corporativa";
    content: string;
    source: string;
  },
  chave?: string,
): Promise<unknown> {
  return apiPost("/ai-memory", input, chave);
}

export interface AvisoDeCustoDto {
  disponivel: boolean;
  mensagem: string;
  maximoUsd: number | null;
  maximoBrl: number | null;
}

/** Custo máximo de uma ação de IA, pedido ao montar o botão. Não gasta IA. */
export function getCustoDeIa(acao: string): Promise<AvisoDeCustoDto> {
  return apiGet(`/ai/cost-notice/${encodeURIComponent(acao)}`);
}
