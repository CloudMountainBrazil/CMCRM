import { apiGet, apiPost } from "./client.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o envio da oportunidade para a
 * fila de pré-vendas.
 *
 * Os campos da ficha são os de `ProjectSheet` da spec `16-contratos/presales-inbound.v1.yaml`, e
 * os nomes vêm de lá em `snake_case` de propósito: é o corpo que viaja para o outro produto, e
 * renomear no caminho criaria uma terceira grafia para os mesmos campos.
 */

export const MODOS_DE_ORIENTACAO = [
  "Vendor-neutral",
  "Preferred manufacturer",
  "Mandatory manufacturer",
  "Existing customer standard",
  "Free AI recommendation",
] as const;
export type ModoDeOrientacao = (typeof MODOS_DE_ORIENTACAO)[number];

export const ROTULO_DA_ORIENTACAO: Record<ModoDeOrientacao, string> = {
  "Vendor-neutral": "Neutro entre fabricantes",
  "Preferred manufacturer": "Fabricante preferencial",
  "Mandatory manufacturer": "Fabricante obrigatório",
  "Existing customer standard": "Padrão já usado pelo cliente",
  "Free AI recommendation": "Recomendação livre da IA",
};

export const IDIOMAS = ["Portuguese", "English", "Spanish"] as const;
export type IdiomaDaFicha = (typeof IDIOMAS)[number];

/**
 * U-INT-14-cmcrm (QA F3, 09/11/2026, INT-013) — mesmo padrao de `ROTULO_DA_ORIENTACAO`: o
 * VALOR que viaja para o PreSales continua em ingles (campo de `ProjectSheet`, contrato
 * `16-contratos/presales-inbound.v1.yaml`), só o RÓTULO que a tela mostra muda.
 */
export const ROTULO_DO_IDIOMA: Record<IdiomaDaFicha, string> = {
  Portuguese: "Português",
  English: "Inglês",
  Spanish: "Espanhol",
};

export interface ProjectSheetDto {
  title: string;
  vertical: string;
  description: string;
  deadline: string;
  proposal_validity_date: string;
  output_language?: IdiomaDaFicha;
  proposal_language?: IdiomaDaFicha;
  ai_orientation_mode: ModoDeOrientacao;
  ai_orientation_text?: string;
  procurement_modality?: string;
  procurement_subtype?: string;
}

export interface PresalesStatusDto {
  hasKey: boolean;
  keyHint: string | null;
  keyReceivedAt: string | null;
  keyRemovedAt: string | null;
  environment: string | null;
  presalesInstallationId: string | null;
  presalesCustomerId: string | null;
  presalesEnvironment: string | null;
  queueEnabled: boolean | null;
  verifiedAt: string | null;
  verifyError: string | null;
  crossEnvironment: boolean;
  baseUrlConfigured: boolean;
  baseUrlHost: string | null;
  integrado: boolean;
  motivo: string | null;
}

export interface DocumentoElegivelDto {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  status: string;
  extractedChars: number;
  enviavel: boolean;
  motivo: string | null;
}

export interface RascunhoDaFichaDto {
  sheet: Partial<ProjectSheetDto>;
  faltando: string[];
  documentos: DocumentoElegivelDto[];
  caracteresLidos: number;
  custoUsd: number | null;
  aviso: string | null;
}

export interface DemandaDocumentoDto {
  id: string;
  demandId: string;
  documentRef: string;
  filename: string;
  mimeType: string;
  sizeBytes: string | number;
  sha256: string;
  uploadStatus: "pendente" | "enviado" | "ja_existia" | "falhou";
  uploadError: string | null;
  uploadedAt: string | null;
}

/**
 * F3 do doc 16 (D30) — um evento da timeline, como o PreSales o empurrou.
 *
 * `occurredAt` é o instante do FATO e `receivedAt` o da chegada. Os dois aparecem na tela quando
 * divergem: sem isso, uma entrega que atrasou uma hora ficaria indistinguível de um trabalho que
 * demorou uma hora — e é justamente essa diferença que a medição de tempo de resposta (D20) mede.
 */
export interface DemandaEventoDto {
  id: string;
  demandId: string;
  event: string;
  occurredAt: string;
  receivedAt: string;
  isMilestone: boolean;
  actorName: string | null;
  note: string | null;
  reason: string | null;
  elapsedSinceSentSeconds: number | null;
  elapsedSinceAssignedSeconds: number | null;
}

export interface RiscoTecnicoDto {
  description: string;
  severity?: "baixa" | "media" | "alta";
}

/** O retrato do projeto vinculado, substituído por completo a cada `PUT` do PreSales (D25). */
export interface DemandaProjetoDto {
  demandId: string;
  presalesProjectId: string;
  status: string;
  ownerName: string | null;
  scopeSummary: string | null;
  technicalRisks: RiscoTecnicoDto[];
  poc: {
    exists?: boolean;
    status?: string;
    acceptance_decision?: string;
    accepted_at?: string;
  } | null;
  workingValue: { amount: number; currency: string; computed_at?: string } | null;
  link: string | null;
  appliedAt: string;
}

export const ROTULO_DO_EVENTO: Record<string, string> = {
  assigned: "Assumida",
  reassigned: "Passada para outra pessoa",
  in_analysis: "Análise técnica iniciada",
  returned: "Devolvida",
  cancellation_ack: "Cancelamento confirmado",
  completed: "Concluída",
  poc_started: "POC iniciada",
  poc_accepted: "POC aceita",
  pricing_ready: "Precificação pronta",
  proposal_ready: "Proposta pronta",
  proposal_sent: "Proposta enviada ao cliente",
  proposal_accepted: "Proposta aceita",
  proposal_rejected: "Proposta recusada",
  // O rotulo diz QUEM recusou, porque e a unica coisa que separa este evento do de cima.
  proposal_declined: "Recusada pelo cliente",
  sla_breached: "Prazo vencido",
};

/**
 * Rótulos da POC do outro lado.
 *
 * O contrato declara `poc.status` como texto livre — quem o preenche é o PreSales, com o enum
 * DELE. Um mapa, e não uma tradução automática: valor desconhecido aparece como veio, que é
 * melhor do que sumir ou virar um "—" que esconderia informação real.
 */
export const ROTULO_DO_STATUS_DA_POC: Record<string, string> = {
  not_started: "não iniciada",
  in_progress: "em andamento",
  completed: "concluída",
  canceled: "cancelada",
  cancelled: "cancelada",
  on_hold: "em espera",
};

export const ROTULO_DA_DECISAO_DA_POC: Record<string, string> = {
  pending: "pendente",
  pendente: "pendente",
  approved: "aprovada",
  rejected: "recusada",
  won: "ganha",
  lost: "perdida",
};

export const ROTULO_DO_STATUS_DO_PROJETO: Record<string, string> = {
  draft: "Rascunho",
  analysis_in_progress: "Análise em andamento",
  waiting_customer: "Aguardando o cliente",
  waiting_internal: "Aguardando interno",
  completed: "Concluído",
  canceled: "Cancelado",
};

export interface DemandaDto {
  id: string;
  demandRef: string;
  sequence: number;
  /** F6 acrescentou `espelho`: a demanda que nasceu do outro lado e nunca foi entregue daqui. */
  deliveryStatus: "pendente" | "entregando" | "entregue" | "falhou" | "espelho";
  deliveryError: string | null;
  deliveryAttempts: number;
  deliveredAt: string | null;
  remoteStatus: string | null;
  remoteAssignedTo: string | null;
  remoteAssignedAt: string | null;
  remoteProjectId: string | null;
  remoteReturnedReason: string | null;
  remoteDueAt: string | null;
  remoteStateAt: string | null;
  sheet: ProjectSheetDto;
  objective: string | null;
  sentAt: string;
  sentByName: string | null;
  documentos: DemandaDocumentoDto[];
  /** F3: a timeline, do mais recente para o mais antigo pelo instante do fato. */
  eventos: DemandaEventoDto[];
  /** F3: o retrato do projeto vinculado, ou `null` enquanto o PreSales não mandou nenhum. */
  projeto: DemandaProjetoDto | null;
  /** F5/F7: quantas atualizações pós-envio (D27) o pré-vendas ainda não decidiu. */
  remotePendingUpdates: number;
  /** F7: quando a última atualização pós-envio saiu daqui. */
  lastPatchAt: string | null;
  /** F7 (D18): os pedidos de cancelamento desta demanda, do mais recente ao mais antigo. */
  cancelamentos: DemandaCancelamentoDto[];
}

/** F7 (D18) — o pedido de cancelamento e o veredito do líder direto. */
export interface DemandaCancelamentoDto {
  id: string;
  demandId: string;
  justification: string;
  status: "pendente" | "aprovado" | "recusado";
  /** De que régua da D18 o aprovador saiu. */
  approverKind: "team_manager" | "org_admin";
  approverUserId: string | null;
  approverName: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** O que o PreSales respondeu: cancelou na hora, ou registrou o pedido de encerramento. */
  outcome: "cancelled" | "cancellation_requested" | null;
  sentAt: string | null;
  sendError: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export function getPresalesStatus(): Promise<PresalesStatusDto> {
  return apiGet<PresalesStatusDto>("/presales/status");
}

export function verifyPresalesPair(): Promise<PresalesStatusDto> {
  return apiPost<PresalesStatusDto>("/presales/verify");
}

export function draftPresalesSheet(opportunityId: string): Promise<RascunhoDaFichaDto> {
  return apiPost<RascunhoDaFichaDto>(`/presales/opportunities/${opportunityId}/sheet-draft`);
}

export function listPresalesDemands(opportunityId: string): Promise<DemandaDto[]> {
  return apiGet<DemandaDto[]>(`/presales/opportunities/${opportunityId}/demands`);
}

export function createPresalesDemand(
  opportunityId: string,
  body: {
    sheet: ProjectSheetDto;
    objective?: string;
    documentIds?: string[];
    marginPercent?: number;
  },
): Promise<{ id: string; demandRef: string; sequence: number; documentos: number }> {
  return apiPost(`/presales/opportunities/${opportunityId}/demands`, body);
}

/**
 * F5 (D20): a média da equipe de pré-vendas. AGREGADO, e nunca por pessoa.
 *
 * O vendedor precisa de um ponto de comparação para o tempo da demanda dele — "6 h" só quer dizer
 * alguma coisa ao lado de "a equipe costuma levar 11 h". O que ele NÃO vê é quem levou quanto: o
 * desempenho por pessoa fica no PreSales, e essa fronteira é decisão do dono.
 */
export interface MediasDeRespostaDto {
  days: number;
  since: string;
  ateAssumirSegundos: number | null;
  ateAnaliseSegundos: number | null;
  ateConcluirSegundos: number | null;
  amostraAteAssumir: number;
  amostraAteAnalise: number;
  amostraAteConcluir: number;
  demandas: number;
}

export function getPresalesResponseTimes(): Promise<MediasDeRespostaDto> {
  return apiGet<MediasDeRespostaDto>("/presales/response-times");
}

export function retryPresalesDemand(demandId: string): Promise<{ ok: boolean }> {
  return apiPost(`/presales/demands/${demandId}/retry`);
}

export function reconcilePresalesDemand(
  demandId: string,
): Promise<{ ok: boolean; status: number; remoteStatus: string | null }> {
  return apiPost(`/presales/demands/${demandId}/reconcile`);
}

/** F7 (D18): pede o cancelamento — nasce PENDENTE e nada sai daqui até o líder aprovar. */
export function requestPresalesCancellation(
  demandId: string,
  justification: string,
): Promise<{
  id: string;
  status: string;
  approver: { id: string; name: string | null; kind: string };
}> {
  return apiPost(`/presales/demands/${demandId}/cancel`, { justification });
}

/** F7 (D18): o veredito do líder direto. Aprovado, o worker leva ao PreSales. */
export function decidePresalesCancellation(
  cancellationId: string,
  aprovado: boolean,
  note?: string,
): Promise<{ id: string; status: string }> {
  return apiPost(`/presales/cancellations/${cancellationId}/decide`, { aprovado, note });
}

/** Rótulos do ciclo da Demanda do outro lado (`DemandState.status` da spec). */
export const ROTULO_DO_ESTADO_REMOTO: Record<string, string> = {
  queued: "Na fila, sem dono",
  assigned: "Assumida",
  in_analysis: "Em análise",
  returned: "Devolvida",
  cancelled: "Cancelada",
  completed: "Concluída",
};
