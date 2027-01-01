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
  /** 0174: item do catálogo escolhido na ficha; o servidor grava na oportunidade. */
  vertical_id?: string;
  subvertical?: string;
  subvertical_id?: string;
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

export interface PreviaComercialDto {
  value: number | null;
  currency: string;
  probability: number | null;
  expectedCloseDate: string | null;
  risks: string[];
  stage: string | null;
  origin: string | null;
}

export interface RascunhoDaFichaDto {
  comercial?: PreviaComercialDto;
  sheet: Partial<ProjectSheetDto>;
  faltando: string[];
  documentos: DocumentoElegivelDto[];
  caracteresLidos: number;
  custoUsd: number | null;
  aviso: string | null;
  ultimaSequencia?: number;
}

/**
 * UUID v4 desta confirmação. `getRandomValues` existe também em HTTP puro, onde
 * `crypto.randomUUID` não existe.
 */
export function novaChaveDeConfirmacao(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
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
  /**
   * Obra 2 (`cmcrm-inbound.v1`, catálogo de eventos): os números do fato — conformidade, pontos a
   * confirmar, versão. Chaves e tipos por evento são fixos no contrato; o valor é sempre plano
   * (texto, número ou booleano). Ausente enquanto o PreSales antigo não manda `details`.
   */
  details?: DetalhesDoEvento;
}

/** `details` de um evento: objeto plano, sem aninhamento e sem `null` (contrato, ajuste A5). */
export type DetalhesDoEvento = Record<string, string | number | boolean>;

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

/**
 * Os 30 nomes de evento do contrato `cmcrm-inbound.v1` (catálogo da obra 2, 16/11/2026): os 15 que
 * já existiam mais os 15 novos (o 29º, `requirements_review_reopened`, é do adendo de 17/11; o 30º, `proposal_discarded`, é do CRM-DISC). A lista é fechada de propósito — `Record<NomeDeEvento, …>` abaixo
 * obriga todo mapa a cobrir o nome novo, e é por isso que o compilador, não a revisão, acusa o
 * esquecimento.
 */
export const EVENTOS_DO_CONTRATO = [
  "assigned",
  "reassigned",
  "in_analysis",
  "returned",
  "cancellation_ack",
  "completed",
  "sla_breached",
  "proposal_ready",
  "proposal_rejected",
  "proposal_sent",
  "proposal_accepted",
  "proposal_declined",
  "poc_started",
  "poc_accepted",
  "pricing_ready",
  "analysis_completed",
  "analysis_failed",
  "section_reanalyzed",
  "conformity_updated",
  "documents_added",
  "proposal_generated",
  "proposal_submitted",
  "proposal_step_approved",
  "poc_created",
  "poc_pending_approval",
  "poc_lost",
  "requirements_reviewed",
  "project_canceled",
  "requirements_review_reopened",
  // CRM-DISC (07/12/2026): o Pre-Sales descartou um rascunho de proposta já entregue. 30º nome.
  "proposal_discarded",
] as const;
export type NomeDeEvento = (typeof EVENTOS_DO_CONTRATO)[number];

export const ROTULO_DO_EVENTO: Record<NomeDeEvento, string> = {
  assigned: "Assumida",
  reassigned: "Passada para outra pessoa",
  in_analysis: "Análise técnica iniciada",
  returned: "Devolvida",
  cancellation_ack: "Cancelamento confirmado",
  completed: "Concluída",
  sla_breached: "Prazo vencido",
  proposal_ready: "Proposta aprovada internamente",
  proposal_rejected: "Rejeitada na aprovação interna",
  proposal_sent: "Proposta entregue pelo CMPCP",
  proposal_accepted: "Aceita pelo cliente",
  proposal_declined: "Recusada pelo cliente",
  poc_started: "POC iniciada",
  poc_accepted: "POC aprovada: ganha",
  pricing_ready: "Precificação pronta",
  analysis_completed: "Análise por IA concluída",
  analysis_failed: "Análise por IA falhou",
  section_reanalyzed: "Seção reanalisada",
  conformity_updated: "Conformidade atualizada",
  documents_added: "Documentos anexados",
  proposal_generated: "Proposta gerada",
  proposal_submitted: "Enviada para aprovação interna",
  proposal_step_approved: "Etapa de aprovação concluída",
  poc_created: "POC criada",
  poc_pending_approval: "POC aguardando aprovação",
  poc_lost: "POC aprovada: perdida",
  requirements_reviewed: "Requisitos revisados",
  project_canceled: "Projeto cancelado no CMPCP",
  requirements_review_reopened: "Revisão de requisitos reaberta",
  proposal_discarded: "Proposta descartada no CMPCP",
};

/** O que a tela escreve para um nome que o contrato não conhece — nunca a chave crua. */
export const ROTULO_DO_EVENTO_DESCONHECIDO = "Evento do CMPCP";

export function eventoConhecido(evento: string): evento is NomeDeEvento {
  return Object.hasOwn(ROTULO_DO_EVENTO, evento);
}

export function rotuloDoEvento(evento: string): string {
  return eventoConhecido(evento) ? ROTULO_DO_EVENTO[evento] : ROTULO_DO_EVENTO_DESCONHECIDO;
}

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
  /** LOTE18: o que desta demanda ainda não chegou ao CMPCP. */
  envios?: EnvioParado[];
  /** LOTE18: há um cancelamento aprovado esperando o envio. */
  cancelamentoNaFila?: boolean;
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
  /** Mesma regra do servidor: só o líder nomeado ou um administrador decide. */
  viewerCanDecide?: boolean;
  /** Não havia outra pessoa habilitada: o próprio solicitante decide. */
  approverIsRequester?: boolean;
  selfDecided?: boolean;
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

/** `documentIds`: os únicos arquivos que a IA pode ler. Sem eles, a ficha vem sem IA. */
export function draftPresalesSheet(
  opportunityId: string,
  documentIds: string[] = [],
): Promise<RascunhoDaFichaDto> {
  return apiPost<RascunhoDaFichaDto>(`/presales/opportunities/${opportunityId}/sheet-draft`, {
    documentIds,
  });
}

export function listPresalesDemands(opportunityId: string): Promise<DemandaDto[]> {
  return apiGet<DemandaDto[]>(`/presales/opportunities/${opportunityId}/demands`);
}

export function createPresalesDemand(
  opportunityId: string,
  body: {
    sheet: ProjectSheetDto;
    objective?: string;
    documentIds: string[];
    documentHashes?: Record<string, string>;
    marginPercent?: number;
    /** A chave desta confirmação: repetir o pedido devolve a mesma demanda. */
    clientRequestId: string;
    /** A última sequência que a prévia mostrava. */
    baseSequence: number;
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

/** Só é chamado depois de a pessoa confirmar o reenvio na tela. */
export function retryPresalesDemand(demandId: string): Promise<{ ok: boolean }> {
  return apiPost(`/presales/demands/${demandId}/retry`, { confirmed: true });
}

/** Um envio da fila de saída que ainda não chegou ao CMPCP. */
export interface EnvioParado {
  id: string;
  tipo: string;
  parado: boolean;
  oQue: string;
  demandId: string | null;
  opportunityId: string | null;
  oportunidade: string | null;
  desde: string;
  motivo: string;
  proximaTentativa: string | null;
  podeEnviarDeNovo: boolean;
}

export function listPresalesEnvios(): Promise<EnvioParado[]> {
  return apiGet<EnvioParado[]>("/presales/envios");
}

export interface FalhaDeEnvio {
  oQue: string;
  desde: string;
}

export function listPresalesFalhas(): Promise<FalhaDeEnvio[]> {
  return apiGet<FalhaDeEnvio[]>("/presales/envios/falhas");
}

export function retryPresalesEnvio(envioId: string): Promise<{ ok: boolean }> {
  return apiPost(`/presales/envios/${envioId}/retry`);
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
  queued: "Na fila, sem responsável",
  assigned: "Assumida",
  in_analysis: "Em análise",
  returned: "Devolvida",
  cancelled: "Cancelada",
  completed: "Concluída",
};
