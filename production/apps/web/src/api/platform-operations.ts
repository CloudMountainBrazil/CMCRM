import { apiDelete, apiGet, apiPost, apiPublicGet, apiPut } from "./client.js";

export interface PlatformInstallationStatusDto {
  installation_id: string | null;
  customer_name: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_logo_base64: string | null;
  license_status: string | null;
  block_mode: string | null;
  /** Bloqueio herdado já vencido, sem efeito até o CMSaaS confirmar. */
  block_pending_confirmation?: string | null;
  modules: string[];
  plan_name: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  license_valid_until: string | null;
  license_verified: boolean;
  last_heartbeat_at: string | null;
  last_heartbeat_ok: boolean | null;
  heartbeat_failures?: number;
  heartbeat_failing_since?: string | null;
  last_heartbeat_error: string | null;
  /** O que o CMSaaS mandou sem a assinatura exigida e por isso não entrou. */
  cmsaas_unsigned?: { item: string; reason: string }[];
}

/** Fase 12 (doc 10 §3): `null` quando nenhum heartbeat rodou ainda (worker do Temporal ainda não subiu ou instalação não registrada no CMSaaS) — telas consumidoras tratam como estado vazio real, nunca fabricam dado. */
export function getPlatformOperationsStatus(): Promise<PlatformInstallationStatusDto | null> {
  return apiGet("/platform-operations/status");
}

/**
 * F6 do doc 17 — o "Licensed to" da tela de entrada.
 *
 * `temMarca: false` é resposta normal (instalação nova, heartbeat que ainda não rodou, licença
 * sem nome de cliente), não um erro. Quem chama some com o bloco nos dois casos.
 */
export interface MarcaPublicaDto {
  temMarca: boolean;
  nome: string | null;
  logoBase64: string | null;
}

/**
 * `apiPublicGet` (sem token) porque é consultada ANTES de qualquer sessão — e porque um `apiGet`
 * aqui arrastaria `getActiveUser()` e o tratamento de 401 do cliente para dentro da tela de login,
 * que é o único lugar do produto onde não haver sessão é o estado esperado.
 *
 * Mesma origem de todo o resto da API: nada de chamada ao CMSaaS a partir do navegador, nada de
 * origem nova na CSP.
 */
export function getMarcaPublica(): Promise<MarcaPublicaDto> {
  return apiPublicGet("/platform-operations/marca-publica");
}

/**
 * Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.2-§2.4) — Administração → Subscrição.
 * Tudo aqui é dado da INSTALAÇÃO, vindo do CMSaaS. O que é do tenant continua em
 * "Dados e branding".
 */

export interface PlatformMessageDto {
  id: string;
  audience: string;
  body: string;
  receivedAt: string;
  remoteCreatedAt: string | null;
  expiresAt: string | null;
  /** Falso = chegou fora de um envelope Ed25519 válido. Não vira aviso; fica no histórico, marcada. */
  signatureOk: boolean;
}

export interface PlatformCommandDto {
  id: string;
  type: string;
  receivedAt: string;
  outcome: string;
  outcomeDetail: string | null;
  ackedAt: string | null;
  ackOk: boolean | null;
  ackError: string | null;
}

export type CmsaasApiKeySource = "banco" | "env" | "ausente";

export interface CmsaasCredentialDto {
  source: CmsaasApiKeySource;
  maskedHint: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface ConnectionTestDto {
  ok: boolean;
  httpStatus: number;
  message: string | null;
  source: CmsaasApiKeySource;
}

export interface ForcedHeartbeatDto {
  ok: boolean;
  httpStatus: number;
  licenseVerified: boolean;
  error?: string;
  apiKeySource?: string;
  inbox?: {
    commandsSignatureOk: boolean;
    messagesSignatureOk: boolean;
    comandosRecebidos: number;
    comandosRegistrados: number;
    comandosConfirmados: number;
    mensagensRecebidas: number;
    mensagensNovas: number;
    mensagensNaoVerificadas: number;
    forcamentos: { idLocal: string; tipo: string }[];
  };
  /** Fase 3: o que este heartbeat LEVOU ao CMSaaS, e o que falhou na coleta. */
  coleta?: {
    logsEnviados: number;
    logsGraves: number;
    logsErro?: string;
    logsAviso?: string;
    findingsEnviados: number;
    scanErro?: string;
    scanDoCache: boolean;
    reenviadoPorComando: boolean;
  };
}

/** `?limit=N` só quando há limite — sem template aninhado, que o lint do projeto proíbe. */
function comLimite(caminho: string, limit?: number): string {
  return limit ? `${caminho}?limit=${limit}` : caminho;
}

export function getPlatformMessages(limit?: number): Promise<PlatformMessageDto[]> {
  return apiGet(comLimite("/platform-operations/messages", limit));
}

/** Só o que pode virar aviso agora: assinatura verificada, não vencido, público certo. */
export function getShellNotices(): Promise<PlatformMessageDto[]> {
  return apiGet("/platform-operations/notices");
}

export function getPlatformCommands(limit?: number): Promise<PlatformCommandDto[]> {
  return apiGet(comLimite("/platform-operations/commands", limit));
}

export interface IacacheItemMortoDto {
  itemId: string;
  occurredAt: string;
  deadAt: string | null;
  taskType: string;
  provider: string;
  model: string;
  estimatedBilledUsd: string;
  reason: string | null;
}

export interface IacacheStatusDto {
  pendentes: number;
  mortosTotal: number;
  mortos: IacacheItemMortoDto[];
}

/** Uso offline antigo (IAcache, desligado) pendente ou recusado. */
export function getIacacheStatus(): Promise<IacacheStatusDto> {
  return apiGet("/platform-operations/iacache");
}

export function getCmsaasCredential(): Promise<CmsaasCredentialDto> {
  return apiGet("/platform-operations/credential");
}

/** Write-only: a chave sobe e nunca volta — a resposta traz só origem e os 4 últimos caracteres. */
export function updateCmsaasCredential(apiKey: string): Promise<CmsaasCredentialDto> {
  return apiPut("/platform-operations/credential", { apiKey });
}

/** Roda no processo da API. Par com `forceHeartbeat`, que roda no worker — é assim que se prova que a troca de chave chegou aos dois. */
export function testCmsaasConnection(): Promise<ConnectionTestDto> {
  return apiPost("/platform-operations/test-connection");
}

export function forceHeartbeat(): Promise<ForcedHeartbeatDto> {
  return apiPost("/platform-operations/force-heartbeat");
}

/**
 * Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8) — Administração → Atualizações.
 *
 * Ler é de `org_admin`; agir exige, além disso, o papel de realm `cmcrm-platform-operator`. Por
 * isso `podeAgir` vem do servidor: a tela desabilita a ação e explica o motivo, em vez de deixar
 * o administrador descobrir a fronteira com um 403 depois de clicar.
 */

export interface PecaDoPlanoDto {
  chave: string;
  rotulo: string;
  verbo: "restaurar" | "drenar" | "reaplicar" | "nao_tocar";
  passos: string[];
  motivo: string;
  afetadaPelaAtualizacao: boolean;
}

export interface PlanoDeAtualizacaoDto {
  refAtual: string;
  refAlvo: string;
  refAlvoExiste: boolean;
  commitsDeDiferenca: number | null;
  arquivosAlterados: number;
  migrationsNovas: string[];
  tocaTemporal: boolean;
  tocaPacotes: boolean;
  pecas: PecaDoPlanoDto[];
  impedimentos: string[];
}

export interface ReleaseOferecidaDto {
  id: string;
  versao: string;
  canal: string | null;
  codeRef: string | null;
  publicadaEm: string | null;
  notasMd: string | null;
}

export interface AgendamentoDto {
  releaseId: string | null;
  versao: string | null;
  codeRef: string | null;
  paraQuando: string;
  agendadoPor: string | null;
  agendadoEm: string | null;
  vencido: boolean;
}

export interface StatusDeAtualizacaoDto {
  versaoAtual: string | null;
  versaoAtualEm: string | null;
  releaseOferecida: ReleaseOferecidaDto | null;
  situacao: "atualizada" | "desatualizada" | "desconhecida";
  conferidoEm: string | null;
  conferidoHaSegundos: number | null;
  /** 1800s. É a latência que a tela nomeia em vez de deixar o botão demorar meia hora em silêncio. */
  intervaloDoHeartbeatSegundos: number;
  ultimoHeartbeatOk: boolean | null;
  ultimoHeartbeatErro: string | null;
  agendamento: AgendamentoDto | null;
  podeAgir: boolean;
  plano: PlanoDeAtualizacaoDto | null;
}

export interface HistoricoDeAtualizacaoDto {
  id: string;
  origem: string;
  releaseVersion: string | null;
  codeRef: string | null;
  versaoAnterior: string | null;
  solicitadoPor: string | null;
  solicitadoEm: string;
  concluidoEm: string | null;
  desfecho: string;
  desfecheDetalhe: string | null;
  plano: PlanoDeAtualizacaoDto | null;
}

export interface SolicitacaoAplicadaDto {
  registroId: string;
  desfecho: string;
  detalhe: string;
  plano: PlanoDeAtualizacaoDto | null;
  heartbeatForcado: { ok: boolean; httpStatus: number };
}

export function getUpdateStatus(): Promise<StatusDeAtualizacaoDto> {
  return apiGet("/platform-operations/updates");
}

export function getUpdateHistory(limit?: number): Promise<HistoricoDeAtualizacaoDto[]> {
  const consulta = limit ? `?limit=${limit}` : "";
  return apiGet(`/platform-operations/updates/history${consulta}`);
}

export function applyUpdateNow(): Promise<SolicitacaoAplicadaDto> {
  return apiPost("/platform-operations/updates/apply-now");
}

export function scheduleUpdate(paraQuando: string): Promise<AgendamentoDto> {
  return apiPost("/platform-operations/updates/schedule", { paraQuando });
}

export function cancelScheduledUpdate(): Promise<{ cancelado: boolean }> {
  return apiDelete("/platform-operations/updates/schedule");
}
