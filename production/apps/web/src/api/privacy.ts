import { apiDownload, apiGet, apiPatch, apiPost } from "./client.js";

/** Fase 1 do doc 14 — LGPD: retenção, direito do titular e exportação de dados do tenant. */
export type TipoDeTitular = "pessoa" | "lead" | "usuario";

export interface RetentionPolicyDto {
  dataType: string;
  label: string;
  description: string;
  /** `null`: sem sugestão (conversas). O campo fica vazio. */
  defaultDays: number | null;
  hasStoredFiles: boolean;
  /** false = a organização nunca salvou política para este tipo; o que se vê é o padrão sugerido. */
  configured: boolean;
  retentionDays: number | null;
  enabled: boolean;
  updatedAt: string | null;
}

export interface DataSubjectRequestDto {
  id: string;
  kind: "acesso" | "esquecimento" | "portabilidade";
  subjectType: TipoDeTitular;
  subjectId: string | null;
  subjectLabel: string;
  status: "pendente" | "concluido" | "rejeitado";
  notes: string | null;
  result: unknown;
  executedAt: string | null;
  createdAt: string;
  requestedByName: string | null;
  executedByName?: string | null;
  responsibleUserId?: string | null;
  responsibleName?: string | null;
  /** Os dados do titular já foram eliminados: não há arquivo a entregar. */
  subjectErased?: boolean;
  /** Pedido encerrado sem abrir tudo: o texto a enviar ao titular. */
  ressalva?: string | null;
}

export interface RetentionSweepResultDto {
  organizationsScanned: number;
  deletedByType: Record<string, number>;
  storageObjectsDeleted: number;
  errors: string[];
}

export function listRetentionPolicies(): Promise<RetentionPolicyDto[]> {
  return apiGet("/privacy/retention-policies");
}

export function upsertRetentionPolicy(
  dataType: string,
  payload: { retentionDays: number; enabled: boolean },
): Promise<unknown> {
  return apiPatch(`/privacy/retention-policies/${dataType}`, payload);
}

/** Quantos registros sairiam com este prazo (criados antes de `antesDe`). Não salva nada. */
export function previaDoPrazo(
  dataType: string,
  dias: number,
): Promise<{ quantidade: number; antesDe: string }> {
  return apiGet(`/privacy/retention-policies/${dataType}/preview?dias=${dias}`);
}

export function runRetentionSweep(senha?: string): Promise<RetentionSweepResultDto> {
  return apiPost("/privacy/retention/run", senha ? { senha } : {});
}

export function listDataSubjectRequests(): Promise<DataSubjectRequestDto[]> {
  return apiGet("/privacy/data-subject-requests");
}

export function createDataSubjectRequest(
  payload: {
    kind: "acesso" | "esquecimento" | "portabilidade";
    subjectType: TipoDeTitular;
    subjectId: string;
    notes?: string;
    responsibleUserId?: string;
  },
  chave?: string,
): Promise<DataSubjectRequestDto> {
  return apiPost("/privacy/data-subject-requests", payload, chave);
}

export function assignDataSubjectRequest(id: string, responsibleUserId: string): Promise<unknown> {
  return apiPost(`/privacy/data-subject-requests/${id}/responsible`, { responsibleUserId });
}

export function executeDataSubjectRequest(
  id: string,
  senha?: string,
): Promise<DataSubjectRequestDto> {
  return apiPost(`/privacy/data-subject-requests/${id}/execute`, senha ? { senha } : {});
}

export function rejectDataSubjectRequest(id: string, notes?: string): Promise<unknown> {
  return apiPost(`/privacy/data-subject-requests/${id}/reject`, { notes });
}

export interface ExportacaoDto {
  id: string;
  status: "preparando" | "pronto" | "falhou" | "cancelado" | "expirado";
  pedidoPor: string | null;
  pedidoEm: string;
  terminadoEm: string | null;
  disponivelAte: string | null;
  registros: number | null;
  tamanhoBytes: number | null;
}

export function ultimaExportacao(): Promise<{ exportacao: ExportacaoDto | null }> {
  return apiGet("/privacy/export");
}

export function pedirExportacao(): Promise<{ exportacao: ExportacaoDto }> {
  return apiPost("/privacy/export", {});
}

export function cancelarExportacao(id: string): Promise<{ exportacao: ExportacaoDto }> {
  return apiPost(`/privacy/export/${id}/cancel`, {});
}

export function baixarExportacao(id: string): Promise<{ blob: Blob; fileName: string }> {
  return apiDownload(`/privacy/export/${id}/file`);
}

export type MotivoDeEncerramento = "chave_perdida" | "registro_danificado";

export interface EncerramentoPayload {
  motivo: MotivoDeEncerramento;
  confirmaPerdaDaChave?: boolean;
  senha?: string;
}

export function encerrarPedidoSemAbrir(id: string, payload: EncerramentoPayload): Promise<unknown> {
  return apiPost(`/privacy/data-subject-requests/${id}/close`, payload);
}

/** Como a pessoa confirma a identidade: a própria senha, ou ter entrado há pouco pelo CMIaM. */
export interface ConfirmacaoDto {
  modo: "senha" | "entrada";
  confirmada: boolean;
}

export interface ItemDaPreviaDto {
  item: string;
  quantidade: number | null;
  motivo?: string;
}

export interface PreviaDoEsquecimentoDto {
  titular: string;
  contato: string;
  elimina: ItemDaPreviaDto[];
  anonimiza: ItemDaPreviaDto[];
  guarda: ItemDaPreviaDto[];
  podeFicar?: string[];
  recusa?: string | null;
}

export interface PreviaDoExpurgoDto {
  tipos: Array<{ tipo: string; rotulo: string; prazoDias: number; quantidade: number }>;
  total: number;
}

export interface ArquivoDoTitularDto {
  nome: string;
  tipo: string;
  conteudo: string;
  sha256: string;
  secoes: Array<{ titulo: string; registros: Array<Array<{ campo: string; valor: string }>> }>;
  /** O que ficou de fora do arquivo e por quê; é para quem atende, não vai ao titular. */
  avisos?: string[];
}

export type FormaDeEntrega = "email" | "pessoalmente" | "correio" | "outro";

export function getConfirmacao(): Promise<ConfirmacaoDto> {
  return apiGet("/privacy/confirmacao");
}

export function previaDoExpurgo(): Promise<PreviaDoExpurgoDto> {
  return apiGet("/privacy/retention/preview");
}

export function previaDoEsquecimento(id: string): Promise<PreviaDoEsquecimentoDto> {
  return apiGet(`/privacy/data-subject-requests/${id}/preview`);
}

export function prepararArquivoDoTitular(id: string): Promise<ArquivoDoTitularDto> {
  return apiPost(`/privacy/data-subject-requests/${id}/file`, {});
}

export function registrarEntrega(
  id: string,
  payload: { forma: FormaDeEntrega; resposta: string },
): Promise<unknown> {
  return apiPost(`/privacy/data-subject-requests/${id}/deliver`, payload);
}

export interface TrocaDeTextoDto {
  id: string;
  subjectKind: "pessoa" | "lead" | "usuario";
  status: "pendente" | "andando" | "concluido" | "incompleto" | "falhou";
  passo: number;
  total: number;
  trocas: { lugar: string; vezes: number }[];
  restam: { lugar: string; vezes: number }[];
  duvidas: { lugar: string; vezes: number }[];
  /** Registros que não abriram: enquanto houver, a troca não conclui. */
  ilegiveis?: { lugar: string; vezes: number }[];
  aguardandoEntrega: number;
  feitos: number;
  registros: number;
  parado: boolean;
  pedidoId: string | null;
  avisos: string[];
  criadoEm: string;
  concluidoEm: string | null;
  /** Fechada por um administrador sem conferir os registros ilegíveis. */
  encerrado?: { em: string; motivo: string } | null;
  ressalva?: string | null;
}

export function encerrarTrocaDeTexto(id: string, payload: EncerramentoPayload): Promise<unknown> {
  return apiPost(`/privacy/erasure-jobs/${id}/close`, payload);
}

export function listarTrocasDeTexto(): Promise<TrocaDeTextoDto[]> {
  return apiGet("/privacy/erasure-jobs");
}

export function continuarTrocaDeTexto(id: string): Promise<TrocaDeTextoDto> {
  return apiPost(`/privacy/erasure-jobs/${id}/resume`, {});
}

export interface DemandaRetidaDto {
  id: string;
  demandRef: string;
  status: string;
  opportunityId: string;
  podeDescartar: boolean;
}

export function listarDemandasRetidas(): Promise<DemandaRetidaDto[]> {
  return apiGet("/privacy/erasure-demands");
}

export function descartarDemandaRetida(id: string): Promise<{ descartada: true }> {
  return apiPost(`/privacy/erasure-demands/${id}/discard`, {});
}

export type DecisaoDoPreVendas = "swap_name" | "swap_name_remove_text" | "keep";

export interface PedidoDoPreVendasDto {
  id: string;
  source: "presales";
  userId: string;
  erasedAt: string;
  receivedAt: string;
  opportunities: { id: string; name: string; messages: number }[];
  messageCount: number;
  decision: DecisaoDoPreVendas | null;
  decisionReason: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
}

export function listarPedidosDoPreVendas(): Promise<{
  requests: PedidoDoPreVendasDto[];
  undelivered: { id: string; erasedAt: string; reason: string | null }[];
}> {
  return apiGet("/privacy/pair-erasures");
}

export function decidirPedidoDoPreVendas(
  id: string,
  decision: DecisaoDoPreVendas,
  reason: string,
): Promise<{ messages: number }> {
  return apiPost(`/privacy/pair-erasures/${id}/decision`, {
    decision,
    ...(decision === "keep" ? { reason } : {}),
  });
}
