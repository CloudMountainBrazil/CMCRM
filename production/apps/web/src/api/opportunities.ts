import { apiDelete, apiGet, apiPatch, apiPost } from "./client.js";
import type { DealType } from "./pipelines.js";

export type OpportunityStageType = "aberta" | "ganha" | "perdida";
export type OpportunityStatus = "aberta" | "ganha" | "perdida";

/**
 * CMCRM-014 (QA E2E 08/11/2026) + D-LEGADO (dono, 08/11/2026): mesma lista fechada que o
 * backend valida (`OPPORTUNITY_ORIGINS`, `opportunity-origins.ts`) — "Indicacao" e "Indicação"
 * eram duas chaves distintas na pizza de origem do Meu Dia. `"lead-convertido"` fica de fora
 * das opções do formulário (é gravado automaticamente por `LeadsService.convert()`, nunca
 * escolhido à mão), mas entra no rótulo para a ficha de uma oportunidade já convertida mostrar
 * algo legível em vez do slug.
 *
 * `"presales"` (achado QA F2, 08/11/2026, U-INT-06-cmcrm/f2-cmcrm2-f) segue a mesma regra:
 * gravado automaticamente pela integração do PreSales (`criarOportunidade`, porta de máquina),
 * nunca escolhido à mão numa tela — por isso também fica fora da lista de opções do formulário,
 * mas entra no rótulo ("PreSales") para a ficha de uma oportunidade nascida do PreSales mostrar
 * algo legível.
 */
export const OPPORTUNITY_ORIGINS = [
  "whatsapp",
  "formulario",
  "email",
  "evento",
  "indicacao",
  "importacao",
  "api",
  "integracao",
  "licitacao",
  "manual",
] as const;

export const OPPORTUNITY_ORIGIN_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  licitacao: "Licitação",
  manual: "Manual",
  "lead-convertido": "Convertido de lead",
  presales: "CMPCP",
};

export function opportunityOriginLabel(origin: string | null): string {
  if (!origin) return "—";
  return OPPORTUNITY_ORIGIN_LABEL[origin] ?? origin;
}

export interface OpportunityListItemDto {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  pipelineId: string;
  stageId: string;
  stageKey: string;
  stageName: string;
  stageType: OpportunityStageType;
  /** doc 14 Fase 5 escopo 2 (D19): é o tipo que escolhe o pipeline na criação. */
  dealType: DealType;
  ownerUserId: string | null;
  ownerName: string | null;
  /** Só na fila "Sem dono" (CRM-L13): `inativo` = o dono atual saiu e a oportunidade espera troca. */
  ownerStatus?: string | null;
  presalesUserId: string | null;
  presalesUserName: string | null;
  origin: string | null;
  status: OpportunityStatus;
  /** Vem como string do backend (tipo `numeric` do Postgres) — converta antes de formatar (ver `opportunityValueNumber` em `format.ts`). */
  value: string;
  currency: string;
  expectedCloseDate: string | null;
  /** Quando a venda ganha conta nas metas e relatórios. */
  saleClosedAt?: string | null;
  probability: number | null;
  nextAction: string | null;
  nextActionDate: string | null;
  /** A mesma severidade que o contador "Em risco" usa; `null` em negócio fechado. */
  riskSeverity?: "baixo" | "medio" | "alto" | "critico" | null;
  outcomeReason: string | null;
  latestProposalSummary: string | null;
  /** Versão da proposta liberada de onde o valor vem; nula = estimativa editável. */
  valueProposalVersion?: number | null;
  /** CRM-FINAL4: estado vivo da proposta do Pre-Sales mais recente (mesmo cálculo da lista de propostas). */
  latestProposalPresalesEstado?: string | null;
  risks: string[];
  lastContactAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 0174: catálogo de vertical. `verticalText` é o texto livre antigo, só leitura. */
  verticalId?: string | null;
  verticalName?: string | null;
  verticalActive?: boolean | null;
  subverticalId?: string | null;
  subverticalName?: string | null;
  subverticalActive?: boolean | null;
  verticalText?: string | null;
  /** U-CRMB-22-LISTA (dono 09/11/2026) — valor (já formatado em label) por `fieldDefinitionId`, só dos campos `showInList`. */
  customFields: Record<string, string>;
}

export type OpportunityDetailDto = OpportunityListItemDto;

export interface CreateOpportunityPayload {
  name: string;
  companyId: string;
  /** Omitido = `nova_venda`. Roteia para o pipeline que atende o tipo. */
  dealType?: DealType;
  pipelineId?: string;
  stageId?: string;
  ownerUserId?: string;
  presalesUserId?: string;
  origin?: string;
  value?: number;
  currency?: string;
  expectedCloseDate?: string;
  probability?: number;
  nextAction?: string;
  nextActionDate?: string;
  risks?: string[];
  /** 0174: id do item do catálogo; `null` limpa. */
  verticalId?: string | null;
  subverticalId?: string | null;
  /** U-CRMB-22 (CMCRM-050) — por `fieldDefinitionId`, validado/gravado ATOMICAMENTE no create. */
  customFields?: Record<string, string | number | boolean | null>;
}

export type UpdateOpportunityPayload = Partial<CreateOpportunityPayload> & {
  outcomeReason?: string;
  latestProposalSummary?: string;
};

export interface MoveOpportunityStagePayload {
  stageId: string;
  nextAction?: string;
  expectedCloseDate?: string;
  outcomeReason?: string;
  /** Data em que a venda foi fechada (AAAA-MM-DD), só ao ganhar. */
  effectiveCloseDate?: string;
  justification?: string;
}

/**
 * Oportunidades reais (Fase 3, doc 10 §3, módulo `opportunities`) — evolução real do
 * Kanban/tabela do protótipo (Gate C `oportunidades-v1.html`): mesma UX de
 * Kanban+tabela+painel lateral, agora dado real via estes endpoints (`JwtAuthGuard` +
 * `BusinessWriteGuard` nas rotas de escrita, 403 real para Visualizador).
 */
export function listOpportunities(
  query?: string,
  companyId?: string,
  /** U-CRMB-22-LISTA (dono 09/11/2026) — os dois sempre juntos, mesma regra do backend. */
  customFieldId?: string,
  customFieldValue?: string,
  vertical?: { verticalId: string; subverticalId: string },
): Promise<OpportunityListItemDto[]> {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim());
  if (companyId) params.set("companyId", companyId);
  if (customFieldId) params.set("customFieldId", customFieldId);
  if (customFieldValue) params.set("customFieldValue", customFieldValue);
  if (vertical?.verticalId) params.set("verticalId", vertical.verticalId);
  if (vertical?.subverticalId) params.set("subverticalId", vertical.subverticalId);
  const search = params.toString();
  return apiGet(`/opportunities${search ? "?" + search : ""}`);
}

export function getOpportunity(id: string): Promise<OpportunityDetailDto> {
  return apiGet(`/opportunities/${id}`);
}

/** CRM-G3b: reabertura (ganha/perdida -> aberta) com o desfecho que foi desfeito. */
export interface OpportunityReopeningDto {
  id: string;
  previousStatus: "ganha" | "perdida";
  previousOutcomeReason: string | null;
  fromStageId: string | null;
  toStageId: string;
  changedByUserId: string | null;
  changedByName: string | null;
  changedAt: string;
}

/** CRM-CADEIA: marco da linha do tempo do negócio (sem detalhe técnico da auditoria). */
export interface OpportunityTimelineItemDto {
  id: string;
  at: string;
  kind: string;
  title: string;
  detail: string | null;
  actorName: string | null;
}

export function listOpportunityTimeline(
  id: string,
): Promise<{ items: OpportunityTimelineItemDto[] }> {
  return apiGet(`/opportunities/${id}/timeline`);
}

export function listOpportunityReopenings(id: string): Promise<OpportunityReopeningDto[]> {
  return apiGet(`/opportunities/${id}/reopenings`);
}

export function createOpportunity(
  payload: CreateOpportunityPayload,
  chave?: string,
): Promise<OpportunityDetailDto> {
  return apiPost("/opportunities", payload, chave);
}

export function updateOpportunity(
  id: string,
  payload: UpdateOpportunityPayload,
): Promise<OpportunityDetailDto> {
  return apiPatch(`/opportunities/${id}`, payload);
}

/** Move de etapa — é aqui que a validação real de campos obrigatórios por etapa acontece (400 real do backend). */
export function moveOpportunityStage(
  id: string,
  payload: MoveOpportunityStagePayload,
): Promise<OpportunityDetailDto> {
  return apiPatch(`/opportunities/${id}/stage`, payload);
}

export function correctSaleDate(
  id: string,
  payload: { effectiveCloseDate: string; justification?: string },
): Promise<OpportunityDetailDto> {
  return apiPatch(`/opportunities/${id}/sale-date`, payload);
}

/**
 * Move a oportunidade para o pipeline que atende o TIPO DE NEGÓCIO dela (doc 14 Fase 5).
 * Reclassificar o tipo não move nada sozinho — mudar de funil é ação humana explícita, e esta
 * é ela. Grava histórico de etapa como qualquer outra movimentação.
 */
export function rerouteOpportunity(id: string): Promise<OpportunityDetailDto> {
  return apiPost(`/opportunities/${id}/reroute`, {});
}

/**
 * F6 do doc 16 (D13 / ADR 0014 §2.10) — a fila de oportunidades SEM DONO.
 *
 * Endpoint próprio, e não `listOpportunities` com um filtro: o recorte de visibilidade daquela
 * listagem é por dono (`owner_user_id in (equipe)`), e uma oportunidade sem dono não está em
 * equipe nenhuma — o filtro a excluiria justamente para o gerente que tem de adotá-la.
 */
export function listUnassignedOpportunities(vertical?: {
  verticalId: string;
  subverticalId: string;
}): Promise<OpportunityListItemDto[]> {
  const params = new URLSearchParams();
  if (vertical?.verticalId) params.set("verticalId", vertical.verticalId);
  if (vertical?.subverticalId) params.set("subverticalId", vertical.subverticalId);
  const search = params.toString();
  return apiGet(`/opportunities/sem-dono${search ? "?" + search : ""}`);
}

/** Adota da fila ou troca o responsável (CRM-L13). 409 quando alguém chegou primeiro. */
export function assignUnassignedOpportunity(
  id: string,
  ownerUserId: string,
): Promise<OpportunityDetailDto> {
  return apiPatch(`/opportunities/sem-dono/${id}/dono`, { ownerUserId });
}

/**
 * CMCRM-026 (QA F4, 10/11/2026) — D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): exclusão
 * LÓGICA, só Administrador da Organização (`OrgAdminGuard`), só enquanto `status === "aberta"`
 * — o servidor recusa com 400 real para ganha/perdida, não só esconde o botão. `DELETE
 * /opportunities/:id`, real desde a F2, sem nenhuma tela que o chamasse até aqui.
 */
export function deleteOpportunity(id: string): Promise<void> {
  return apiDelete(`/opportunities/${id}`);
}
