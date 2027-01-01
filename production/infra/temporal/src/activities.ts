import { Context } from "@temporalio/activity";
import {
  expirarExportacao,
  falharExportacao,
  runTenantExport,
  type DesfechoDaExportacao,
  type TenantExportInput,
} from "./privacy/tenant-export-run.js";
import { redactData, redactText } from "integrations-security";
import { createHash, randomUUID } from "node:crypto";
import { Context as activityContext } from "@temporalio/activity";
import { ApplicationFailure } from "@temporalio/common";
import { Connection, WorkflowClient } from "@temporalio/client";
import { sql, type Kysely, type Transaction } from "kysely";
import { anotarSemProva } from "./platform/sem-prova.js";
import { gravarLicencaAceita, type RecusaDaLicenca } from "./platform/license-accept.js";
import {
  submitHeartbeat,
  verifyCommandsSignature,
  verificarLicencaComLog,
  verifyIaKbBillingSignature,
  type HeartbeatResponse,
  type LicenseStatusPayload,
  ackCommand,
  fetchReleaseNotes,
  avaliarKeyset,
  definirEstadoDoKeyset,
  estadoAtualDoKeyset,
  raizesDeKeyset,
  restaurarEstadoDoKeyset,
  versaoDoKeysetAplicado,
} from "./platform/cmsaas-client.js";
import { CORREIO_INTEGRADO_EM_REVISAO, assinarUsageBatch } from "integrations-security";
import {
  processarEntradaDoHeartbeat,
  registrarDesfechoDoForcamento,
} from "./platform/heartbeat-inbox.js";
import {
  dispararAgendamentoVencido,
  executarApplyUpdate,
  registrarReleaseOferecida,
  gravarEstadoDeAtualizacao,
} from "./platform/update-state.js";
import { getAppVersion } from "./platform/appVersion.js";
import { coletarSystemInfo } from "./platform/system-info.js";
import { coletarStatusDosServicos, type ServicoReportado } from "./platform/services-check.js";
import { checarCanalInterno } from "./ai/autonomy-api-client.js";
import { logger } from "./observability/logger.js";
import {
  confirmarJanelaDeLogs,
  invalidarCacheDoScan,
  montarPayloadDoHeartbeat,
  recuarCursorDeLogs,
} from "./platform/heartbeat-payload.js";
import {
  aplicarDesfechoDoLote,
  EXPORTED_TABLES,
  createDb,
  createPool,
  currentBudgetUsage,
  decidirDesfechoDoLote,
  montarCorpoDoLote,
  proximoLote,
  somaPendenteDoOutbox,
  tentativasDoLote,
  reconcileBudgetWithHeartbeat,
  whereOpportunityNotDeleted,
  withScheduler,
  withTenant,
  resolveCmsaasApiKey,
  type Database,
  reservadorDeSaldoDeIa,
  diaDaOrganizacao,
  diasDeAtrasoDoFechamento,
  fechamentoEmPortugues,
  fusoDaOrganizacao,
  conciliarReservasDeIa,
  formatoDeLicenca,
} from "db";
import {
  aplicarChaveCmpexDaLicenca,
  aplicarChaveDaLicenca,
  gravarKeysetGuardado,
  lerKeysetGuardado,
} from "db";
import {
  applyValueTrailScrub,
  appendErasure,
  erasureLedgerConfigFromEnv,
  readErasuresSince,
  type ErasureKind,
  type ErasureLedgerEntry,
  type ErasureOrigin,
} from "db";
import {
  entregarDemanda,
  reconciliarDemanda,
  subirDocumento,
  marcarEntregaEsgotada,
  marcarUploadEsgotado,
  verificarParDoPresales,
  type EntregaResultado,
  type UploadResultado,
  atualizarDemandaNoPresales,
  cancelarDemandaNoPresales,
  marcarAtualizacaoEsgotada,
  marcarCancelamentoEsgotado,
  expurgarNoPresales,
  type AtualizacaoResultado,
  type CancelamentoResultado,
  type ExpurgoResultado,
} from "./presales/delivery.js";
import { reenviarEnviosPresos } from "./presales/pendentes.js";
import {
  entregarMensagem,
  reenviarMensagensPendentes,
  type DesfechoDaMensagem,
  type MensagemInput,
} from "./presales/messages.js";
import {
  entregarAvisoDeEsquecimento,
  reenviarAvisosPendentes,
  type AvisoInput,
} from "./presales/erasures.js";
import { sincronizarCatalogoDeVerticais } from "./presales/vertical-catalog.js";
import { notificarApiDeAnexoEscaneado } from "./opportunity-messaging/notify-api-of-message-event.js";

// Reexportados para os workflows tiparem o retorno das activities (mesmo padrão das demais).
export type { EntregaResultado, UploadResultado };
// F7 do doc 16 — os workflows do ciclo de vida declaram estes três como retorno.
export type { AtualizacaoResultado, CancelamentoResultado, ExpurgoResultado };
import { chaveDaTentativa } from "./ai/chave-da-tentativa.js";
import {
  transcreverViaGateway,
  gerarEmbeddingsViaGateway,
  chaveDoPasso,
  consultarDesfecho,
  GatewayConflitoDeIdempotenciaError,
  LimiteDeChamadasDeIaError,
  RecusaDeSaldoError,
  gerarTextoViaGateway,
  type GatewayOptions,
  type NaturezaDaChamada,
  type Atribuicao,
} from "ai-gateway";
import { deleteObject, readStoredObject } from "./storage/filesystem-storage.js";
import { extractDraft, locateEvidence } from "./documents/opportunity-draft.js";
import {
  purgeSubjectAuditTrail,
  runRetentionSweep,
  type RetentionSweepResult,
} from "./privacy/retention-sweep.js";
import { capturePipelineHealthSnapshots } from "./health/pipeline-health-snapshot.js";
import {
  captureAccountHealthSnapshots,
  type AccountHealthSnapshotResult,
} from "./health/account-health-snapshot.js";
import {
  runApprovalDeadlineSweep,
  type ApprovalDeadlineSweepResult,
} from "./approvals/approval-deadline-sweep.js";
import {
  runAnalysisScheduleSweep,
  type AnalysisScheduleSweepResult,
} from "./ai/analysis-schedule-sweep.js";

/**
 * Fase 7 do doc 14 - digest proativo do Meu Dia (ver comentario completo em
 * daily-digest-sweep.ts). sendDigestEmail e o envio real, chamado so por
 * finalizeDigestForUserActivity abaixo. O canal WhatsApp (sendDigestWhatsapp) foi
 * descontinuado junto com a integracao WhatsApp Cloud API.
 */
import {
  runDailyDigestSweep,
  DAILY_BRIEFING_PROMPT,
  type DailyDigestSweepResult,
} from "./ai/daily-digest-sweep.js";
export type { DailyDigestSweepResult };
export { DAILY_BRIEFING_PROMPT };
import { sendDigestEmail } from "./integrations/digest-email.js";

// Reexportados para os workflows tiparem o retorno das activities (mesmo padrão das demais).
export type {
  AccountHealthSnapshotResult,
  AnalysisScheduleSweepResult,
  ApprovalDeadlineSweepResult,
};
export type { PipelineHealthSnapshotResult } from "./health/pipeline-health-snapshot.js";
import type { PipelineHealthSnapshotResult } from "./health/pipeline-health-snapshot.js";

// Reexportado para os workflows tiparem o retorno da activity (`typeof activities`).
export type { RetentionSweepResult };
import { scanWithClamav, type ScanResult } from "./scan/clamav-network-scan.js";
import { DocumentRefused, extractDocumentText } from "./documents/text-extraction.js";
import { chunkDocument, DEFAULT_CHUNKING_OPTIONS } from "./documents/chunking.js";
import { BRIEFING_MODEL, generateMeetingBriefing } from "./documents/briefing.js";
import {
  ENRICHMENT_MODEL,
  ENRICHMENT_PROVIDER,
  extractOpportunityEnrichment,
} from "./documents/opportunity-enrichment.js";
import { extractCnpjFromImage } from "./ai/cnpj-vision.js";
import { contadorDaExecucao } from "./ai/limite-de-chamadas.js";
import {
  createGoogleOAuth2Client,
  getGmailProfileEmailAddress,
  loadGoogleOAuthEnvConfig,
  refreshGoogleAccessToken,
  watchCalendar,
  watchGmail,
} from "./integrations/google-adapter.js";
import {
  GraphThrottledError,
  createGraphSubscription,
  createMicrosoftConfidentialClient,
  graphGetDelta,
  loadMicrosoftOAuthEnvConfig,
  refreshMicrosoftAccessToken,
  renewGraphSubscription,
} from "./integrations/microsoft-adapter.js";
import { decryptSecret, encryptSecret } from "integrations-security";
import {
  syncCustomEmailConnection,
  PUBLIC_WEBMAIL_DOMAINS,
  type CustomEmailConnectionRow,
} from "./integrations/imap-sync.js";
import {
  composeReadaiActionItems,
  composeReadaiBriefingSummary,
  extractCandidateDomains,
  type ReadaiActionItem,
  type ReadaiParticipant,
  type ReadaiTopic,
} from "./integrations/readai-matching.js";
import {
  syncGoogleCalendarSource,
  syncMicrosoftCalendarSource,
  type CalendarSyncSource,
  type CalendarSyncResult,
} from "./integrations/calendar-sync.js";
import {
  ModelCallError,
  resolveActor,
  runAgentDryRun,
  runAgentToolLoop,
  type RunAiAgentInput,
  type RunAiAgentOutcome,
} from "./ai/agent-runtime.js";
import { SYSTEM_TRIGGER_EMAIL } from "./ai/ai-agent-trigger.js";
import { buildSystemAiRunRow, PRICING_SOURCE_PROXY } from "./ai/system-ai-run.js";
import { triggerMeetingAgentRun } from "./ai/ai-agent-trigger.js";
import { resolveAutomaticExecution } from "./ai/autonomy-api-client.js";
import {
  elapsedDays,
  type BusinessCalendar,
  type BusinessHours,
  type HolidayRow,
} from "./sla/business-days.js";

/**
 * Regra determinística (doc 07 §2.19, portada de
 * `o spike de runtime de IA do Gate E/src/rules/leadReassignRule.ts` — as funções puras
 * `evaluateLeadReassignRule`/`evaluateSlaAlertRule` viram, aqui, consultas reais contra o
 * Postgres real, executadas pela activity do Temporal (ADR 0003), nunca pelo frontend
 * (premissa operacional backend-first do doc 07 §2.19: "nenhuma execução longa pode depender
 * da aba do navegador continuar aberta"). Thresholds default idênticos ao spike original.
 */
/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A3) — **o SLA passou a ser por
 * organização**. Estas duas constantes deixaram de ser o limite aplicado e viraram apenas o
 * FALLBACK de instalação: `runSlaSweep` lê `organizations.sla_reassign_threshold_days`/
 * `sla_alert_threshold_days` (migration 0041) de cada tenant no laço.
 *
 * O que havia antes: `SLA_REASSIGN_THRESHOLD_DAYS`/`SLA_ALERT_THRESHOLD_DAYS` do processo,
 * aplicadas com o MESMO número a todas as organizações varridas. Numa instalação multi-tenant,
 * um único SLA para todos os clientes não é configuração — é acidente.
 *
 * Continuam existindo porque uma coluna pode chegar nula numa organização inserida fora do
 * bootstrap (script de carga, restore parcial), e nesse caso cair no default histórico é melhor
 * que dividir por `undefined` e nunca disparar SLA nenhum.
 */
const FALLBACK_REASSIGN_THRESHOLD_DAYS = Number(process.env.SLA_REASSIGN_THRESHOLD_DAYS ?? 14);
const FALLBACK_ALERT_THRESHOLD_DAYS = Number(process.env.SLA_ALERT_THRESHOLD_DAYS ?? 7);

let dbInstance: Kysely<Database> | undefined;

function getDb(): Kysely<Database> {
  if (!dbInstance) {
    const connectionString = process.env.APP_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        "APP_DATABASE_URL ausente (worker do Temporal precisa do mesmo .env do apps/api)",
      );
    dbInstance = createDb(createPool(connectionString, 5));
  }
  return dbInstance;
}

/**
 * Pool da role `cmcrm_retention` (migration 0038) — existe só para apagar `audit_log`, que é
 * imutável para `cmcrm_app` desde a migration 0013. Aberto sob demanda: instalação que nunca
 * ligou retenção de auditoria nunca abre esta conexão.
 */
let retentionDbInstance: Kysely<Database> | undefined;

function getRetentionDb(): Kysely<Database> {
  if (!retentionDbInstance) {
    const connectionString = process.env.RETENTION_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        "RETENTION_DATABASE_URL ausente (worker do Temporal precisa do mesmo .env do apps/api)",
      );
    retentionDbInstance = createDb(createPool(connectionString, 2));
  }
  return retentionDbInstance;
}

export interface CaptureAccountHealthInput {
  /** Execução manual limitada a uma organização; ausente quando é o Schedule diário. */
  organizationId?: string;
}

/**
 * Fase 6 do doc 14: snapshot diário de saúde POR CONTA. Mesma fronteira de activity e mesmo
 * registro em `job_runs` da varredura irmã — a Administração precisa poder ver que a série
 * parou de crescer, senão "o health score não caiu" e "a varredura não rodou" ficam
 * indistinguíveis na tela.
 */
export async function captureAccountHealthActivity(
  input: CaptureAccountHealthInput = {},
): Promise<AccountHealthSnapshotResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "snapshot_saude_conta", 1);
  try {
    const result = await captureAccountHealthSnapshots(db, input.organizationId);
    const detail = `${result.organizationsScanned} organização(ões), ${result.accountsScanned} conta(s), ${result.snapshotsWritten} snapshot(s)${result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : ""}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishJobRun(db, jobRunId, "falhou", message);
    throw error;
  }
}

/**
 * Fase 6 do doc 14: varredura dos agendamentos de Análise de IA. Devolve as execuções criadas
 * para o workflow disparar cada agente — a chamada ao provedor continua acontecendo só dentro
 * de `runAiAgentActivity` (ADR 0005 §4 item 6).
 */
export async function sweepAnalysisSchedulesActivity(): Promise<AnalysisScheduleSweepResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "analises_agendadas", 1);
  try {
    const result = await runAnalysisScheduleSweep(db);
    const detail = `${result.due} vencido(s), ${result.triggered.length} disparado(s), ${result.skippedBudget} pulado(s) por orçamento/IA desligada${result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : ""}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishJobRun(db, jobRunId, "falhou", message);
    throw error;
  }
}

/**
 * Fase 7 do doc 14 -- varredura do digest proativo (fase "preparar" -- ver comentario completo
 * em daily-digest-sweep.ts). Devolve quem precisa de geracao nova (o workflow chama o child
 * aiAgentRunWorkflow para cada um) e quem ja esta pronto para envio direto.
 */
export async function sweepDailyDigestActivity(): Promise<DailyDigestSweepResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "digest_proativo", 1);
  try {
    const result = await runDailyDigestSweep(db);
    const errorsSuffix = result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : "";
    const detail = `${result.due} devido(s), ${result.needsGeneration.length} gerando, ${result.readyToSend.length} pronto(s) p/ enviar, ${result.skipped.length} pulado(s)${errorsSuffix}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishJobRun(db, jobRunId, "falhou", message);
    throw error;
  }
}

/**
 * S-CRM-04: varredura do prazo das aprovações de desconto (escala ao administrador, sem expirar).
 * Lógica em `approvals/approval-deadline-sweep.ts`.
 */
export async function sweepApprovalDeadlinesActivity(): Promise<ApprovalDeadlineSweepResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "prazo_aprovacoes", 1);
  try {
    const organizations = await withScheduler(db, (trx) =>
      trx.selectFrom("organizations").select(["id"]).execute(),
    );
    const result = await runApprovalDeadlineSweep(
      db,
      organizations.map((organization) => organization.id),
    );
    const detail = `${result.escalated} escalada(s), ${result.notifications} aviso(s)${result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : ""}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishJobRun(db, jobRunId, "falhou", message);
    throw error;
  }
}

export interface FinalizeDigestForUserInput {
  /** null quando o briefing de hoje ja estava 'concluido' antes do sweep -- nao precisa reler ai_runs, so ler daily_briefings.lines direto. */
  runId: string | null;
  organizationId: string;
  userId: string;
}

export interface FinalizeDigestForUserResult {
  sent: boolean;
  reason: string;
}

/**
 * Mesma extracao de `today-briefing.service.ts#extractLines` (apps/api) -- duplicada aqui de
 * proposito, mesmo motivo de token-crypto.ts. O agente `assistente-comercial` nao tem terminal
 * estruturado; a saida real e texto em `output.summary`.
 */
function extractDigestLines(output: unknown): string[] {
  const summary = (output as { summary?: unknown } | null)?.summary;
  if (typeof summary !== "string") return [];
  return summary
    .split("\n")
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter((line) => line.length > 0)
    .slice(0, 3);
}

/**
 * Fase 7 do doc 14 -- roda DEPOIS do child workflow `aiAgentRunWorkflow` terminar (quando
 * `runId` != null) ou direto (quando o briefing de hoje ja estava 'concluido' antes do sweep):
 * materializa `daily_briefings` (mesma logica de `TodayBriefingService.get()`, duplicada de
 * proposito) e envia pelo canal escolhido. So marca `last_digest_sent_at` em caso de envio
 * REAL -- uma falha de geracao ou de envio nunca marca como enviado.
 */
export async function finalizeDigestForUserActivity(
  input: FinalizeDigestForUserInput,
): Promise<FinalizeDigestForUserResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const fuso = await fusoDaOrganizacao(trx, input.organizationId);
    const todayStr = diaDaOrganizacao(fuso);
    let lines: string[];
    if (input.runId) {
      const run = await trx
        .selectFrom("ai_runs")
        .select(["status", "output"])
        .where("id", "=", input.runId)
        .executeTakeFirst();
      if (!run) return { sent: false, reason: "execucao_nao_encontrada" };
      const extracted = extractDigestLines(run.output);
      const status = run.status === "concluido" && extracted.length > 0 ? "concluido" : "falha";
      await trx
        .updateTable("daily_briefings")
        .set({ lines: JSON.stringify(extracted), status })
        .where("user_id", "=", input.userId)
        // Pela execução, não pela data: terminar depois da meia-noite não perde o resumo.
        .where("ai_run_id", "=", input.runId)
        .execute();
      if (status !== "concluido") return { sent: false, reason: "geracao_falhou" };
      lines = extracted;
    } else {
      const briefing = await trx
        .selectFrom("daily_briefings")
        .select(["lines"])
        .where("user_id", "=", input.userId)
        .where(sql<boolean>`briefing_date = ${todayStr}::date`)
        .executeTakeFirst();
      lines = Array.isArray(briefing?.lines) ? (briefing.lines as string[]) : [];
      if (lines.length === 0) return { sent: false, reason: "sem_conteudo" };
    }

    const prefs = await trx
      .selectFrom("today_digest_preferences")
      .select([
        "digest_channel as digestChannel",
        sql<boolean>`(last_digest_sent_at is not null and (last_digest_sent_at at time zone ${fuso})::date = ${todayStr}::date)`.as(
          "alreadySentToday",
        ),
      ])
      .where("user_id", "=", input.userId)
      .executeTakeFirst();
    const channel = prefs?.digestChannel;

    // Guarda de idempotencia real (mesmo padrao de runAiAgentActivity, acima): a activity tem
    // retry real ate 2 tentativas (workflows.ts) e so grava `last_digest_sent_at` DEPOIS do
    // envio -- um crash do worker entre o envio e o UPDATE (ja aconteceu neste ambiente, ver
    // memoria feedback_aegis_vm_ia_ops_oom_freeze) faz o Temporal reexecutar esta activity do
    // zero, reenviando a mesma mensagem ao cliente real. O sweep (daily-digest-sweep.ts) so
    // filtra quem recebe hoje ANTES de disparar o workflow -- protege contra o sweep rodar 2x
    // no dia, mas nao protege contra o retry desta MESMA activity dentro do mesmo ciclo.
    // Mesmo corte de dia (fuso da organizacao) usado pelo sweep, para ficar consistente.
    if (prefs?.alreadySentToday) {
      return { sent: true, reason: "ja_enviado_hoje" };
    }

    const user = await trx
      .selectFrom("users")
      .select(["email", "name", "phone"])
      .where("id", "=", input.userId)
      .executeTakeFirstOrThrow();

    if (channel === "email") {
      const connection = await trx
        .selectFrom("integration_custom_email_connections")
        .select([
          "smtp_host as smtpHost",
          "smtp_port as smtpPort",
          "smtp_use_tls as smtpUseTls",
          "username",
          "password_encrypted as passwordEncrypted",
        ])
        .where("user_id", "is", null)
        .where("status", "=", "conectado")
        .executeTakeFirst();
      if (!connection) {
        await notifyUser(trx, input.organizationId, input.userId, {
          kind: "digest_canal_indisponivel",
          title: "Digest nao pode ser entregue por e-mail",
          body: "Configure a integracao de e-mail da organizacao em Administracao > Integracoes.",
          route: "/app/admin/integrations",
        });
        return { sent: false, reason: "pulado_canal_nao_configurado" };
      }
      try {
        await sendDigestEmail({ connection, to: user.email, toName: user.name, lines });
      } catch (err) {
        return {
          sent: false,
          reason: `erro_envio_email: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    } else if (channel === "whatsapp") {
      // O canal WhatsApp do digest foi descontinuado (mesma decisão do produto que removeu a
      // integração WhatsApp Cloud API) — `DIGEST_CHANNELS` só aceita "email" desde então e a
      // migration 0082 já converteu toda preferência antiga `digest_channel = 'whatsapp'` para
      // `'email'`. Este ramo não deveria ser alcançável; se ainda assim uma linha chegar aqui
      // com o valor antigo, é um erro real e visível (falha não-retentável da activity), nunca
      // silêncio nem sucesso fingido.
      throw ApplicationFailure.create({
        message:
          "canal de digest 'whatsapp' foi descontinuado — preferência deveria ter sido migrada para 'email' (migration 0082).",
        nonRetryable: true,
      });
    } else {
      return { sent: false, reason: "pulado_canal_ausente" };
    }

    await trx
      .updateTable("today_digest_preferences")
      .set({ last_digest_sent_at: new Date().toISOString() })
      .where("user_id", "=", input.userId)
      .execute();
    return { sent: true, reason: "enviado" };
  });
}

export interface CapturePipelineHealthInput {
  /** Execução manual limitada a uma organização; ausente quando é o Schedule diário. */
  organizationId?: string;
}

/**
 * Fase 5 do doc 14 (escopo 5): grava o snapshot diário de saúde do pipeline/qualidade. A
 * lógica vive em `health/pipeline-health-snapshot.ts`; aqui fica só a fronteira de activity,
 * com o mesmo registro em `job_runs` das demais varreduras — sem isso, a Administração não
 * teria como saber que a série parou de crescer.
 */
export async function capturePipelineHealthActivity(
  input: CapturePipelineHealthInput = {},
): Promise<PipelineHealthSnapshotResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "snapshot_saude_pipeline", 1);
  try {
    const result = await capturePipelineHealthSnapshots(db, input.organizationId);
    const detail = `${result.organizationsScanned} organização(ões), ${result.snapshotsWritten} snapshot(s)${result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : ""}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    await finishJobRun(
      db,
      jobRunId,
      "falhou",
      error instanceof Error ? error.message : String(error),
    );
    throw error;
  }
}

export interface RunRetentionSweepInput {
  /** Execução manual pela Administração limita a varredura a uma organização. */
  organizationId?: string;
  /** Quem clicou em "Executar expurgo agora" — ausente quando é o Schedule diário. */
  actorUserId?: string;
}

/**
 * Fase 1 do doc 14 (LGPD): expurgo agendado. A lógica vive em `privacy/retention-sweep.ts`;
 * aqui fica só a fronteira de activity — pools, storage e o registro de progresso em
 * `job_runs` (mesmo padrão de `runSlaSweep`).
 */
export async function runRetentionSweepActivity(
  input: RunRetentionSweepInput = {},
): Promise<RetentionSweepResult> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "retencao_lgpd", 1);
  try {
    const result = await runRetentionSweep({
      db,
      storageRoot: getStorageRoot(),
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
    });
    const total = Object.values(result.deletedByType).reduce((sum, n) => sum + n, 0);
    const detail = `${result.organizationsScanned} organização(ões), ${total} registro(s) expurgado(s), ${result.storageObjectsDeleted} arquivo(s) removido(s)${result.errors.length > 0 ? `, ${result.errors.length} erro(s)` : ""}`;
    await advanceJobRun(db, jobRunId, detail);
    await finishJobRun(db, jobRunId, result.errors.length > 0 ? "falhou" : "concluido", detail);
    return result;
  } catch (error) {
    await finishJobRun(
      db,
      jobRunId,
      "falhou",
      error instanceof Error ? error.message : String(error),
    );
    throw error;
  }
}

export interface PurgeSubjectAuditInput {
  organizationId: string;
  entityIds: string[];
  /** SEC-2, achado 5: ver `purgeSubjectAuditTrail`. */
  localUserIds?: string[];
  externalIds?: string[];
  keepActions?: string[];
}

/**
 * Fase 1 do doc 14 — completa o direito ao esquecimento ocultando na trilha de auditoria
 * a linha ORIGINAL do titular (ver `purgeSubjectAuditTrail`). Activity separada da
 * varredura porque é síncrona: o administrador está esperando a confirmação do pedido.
 */
export async function purgeSubjectAuditActivity(
  input: PurgeSubjectAuditInput,
): Promise<{ auditEntriesDeleted: number; valueTrailScrubbed: number }> {
  // AUD14: antes da purga (se falhar, o Temporal repete só isto, sem gravar a linha de purga em
  // dobro). Aplica a fila de `opportunity_value_trail.note` que a eliminação deixou no banco.
  const valueTrailScrubbed = await withTenant(
    getRetentionDb(),
    { organizationId: input.organizationId },
    (trx) => applyValueTrailScrub(trx, input.organizationId),
  );
  const result = await purgeSubjectAuditTrail({
    retentionDb: getRetentionDb(),
    organizationId: input.organizationId,
    entityIds: input.entityIds,
    ...(input.localUserIds ? { localUserIds: input.localUserIds } : {}),
    ...(input.externalIds ? { externalIds: input.externalIds } : {}),
    ...(input.keepActions ? { keepActions: input.keepActions } : {}),
  });
  return { auditEntriesDeleted: result.auditEntriesDeleted, valueTrailScrubbed };
}

/**
 * A troca de texto do esquecimento roda SEMPRE dentro do pedido da API. O workflow segue registrado,
 * mas não executa trabalho nenhum: linha em `erasure_text_jobs` é gravável pela conta do programa e
 * o worker tem o papel de retenção.
 */
export async function limparTextoDoEsquecimentoActivity(_input: {
  organizationId: string;
  jobId: string;
}): Promise<{ status: string | null }> {
  return { status: null };
}

export interface RecordErasureInput {
  organizationId: string;
  kind: ErasureKind;
  subjectId: string;
  requestId?: string | null;
  origin?: ErasureOrigin;
}

/**
 * AUD12, item 2 — grava a eliminação no livro-razão FORA do banco (volume do worker, papel de
 * retenção). Só ids. Idempotente para `origin = eliminacao`. Ver `packages/db/src/erasure-ledger.ts`.
 */
export async function recordErasureActivity(
  input: RecordErasureInput,
): Promise<{ seq: number; appended: boolean }> {
  const { entry, appended } = await appendErasure(erasureLedgerConfigFromEnv(), {
    org: input.organizationId,
    tipo: input.kind,
    id: input.subjectId,
    origem: input.origin ?? "eliminacao",
    pedido: input.requestId ?? null,
  });
  return { seq: entry.seq, appended };
}

/** AUD12: eliminações registradas depois de `since` (ISO), já com a cadeia verificada. Só ids. */
export async function readErasureLedgerActivity(input: {
  since: string;
}): Promise<ErasureLedgerEntry[]> {
  return readErasuresSince(erasureLedgerConfigFromEnv(), new Date(input.since));
}

export interface SlaSweepResult {
  organizationsScanned: number;
  reassignments: number;
  alerts: number;
  closingOverdueTasks: number;
}

/**
 * Fase 21 (doc 12 §3, Tema 8, Parte C) — progresso REAL de um job em lote (`job_runs`,
 * migration 0032), consumido pelo rodapé do frontend (`GET /jobs/active`). `job_runs` não tem
 * `organization_id`/RLS (dado da instalação inteira, mesmo raciocínio de
 * `platform_installation_status`) — `db` cru, nunca `withTenant`/`withScheduler`.
 */
async function startJobRun(
  db: Kysely<Database>,
  kind: string,
  totalSteps: number,
): Promise<string> {
  const row = await db
    .insertInto("job_runs")
    .values({ kind, status: "em_execucao", total_steps: totalSteps, completed_steps: 0 })
    .returning(["id"])
    .executeTakeFirstOrThrow();
  return row.id;
}

async function advanceJobRun(
  db: Kysely<Database>,
  jobRunId: string,
  detail?: string,
): Promise<void> {
  await db
    .updateTable("job_runs")
    .set({ completed_steps: sql`completed_steps + 1`, ...(detail !== undefined ? { detail } : {}) })
    .where("id", "=", jobRunId)
    .execute();
}

async function finishJobRun(
  db: Kysely<Database>,
  jobRunId: string,
  status: "concluido" | "falhou",
  detail?: string,
): Promise<void> {
  await db
    .updateTable("job_runs")
    .set({
      status,
      finished_at: new Date().toISOString(),
      ...(detail !== undefined ? { detail } : {}),
    })
    .where("id", "=", jobRunId)
    .execute();
}

/**
 * Fase 21 (doc 12 §3, Tema 8, Parte B) — grava notificação real para 1 usuário
 * (`notifications`, migration 0031), na MESMA trx tenant-scoped de quem chama (nunca uma
 * segunda transação). Usado tanto por `apps/api` (`NotificationsService`, quando há DI) quanto
 * por Activities do Temporal (aqui) — mesmo padrão de escrita direta via Kysely já usado por
 * `sla_events`/`tasks`/`ai_runs` a partir de uma Activity (processo separado, sem NestJS DI).
 */
export async function notifyUser(
  trx: Transaction<Database>,
  organizationId: string,
  userId: string,
  input: {
    kind: string;
    title: string;
    body?: string;
    route: string;
    sourceTable?: string;
    sourceId?: string;
  },
): Promise<void> {
  await trx
    .insertInto("notifications")
    .values({
      organization_id: organizationId,
      user_id: userId,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      route: input.route,
      source_table: input.sourceTable ?? null,
      source_id: input.sourceId ?? null,
    })
    .execute();
}

/**
 * Fallback real quando a fonte não tem um dono individual resolvível (doc 12 §3 Fase 21,
 * decisão de recorte registrada na migration 0031) — todo `org_admin` do tenant recebe.
 */
async function notifyOrgAdmins(
  trx: Transaction<Database>,
  organizationId: string,
  input: {
    kind: string;
    title: string;
    body?: string;
    route: string;
    sourceTable?: string;
    sourceId?: string;
  },
): Promise<void> {
  const admins = await trx
    .selectFrom("users")
    .select("id")
    .where("role", "=", "org_admin")
    .execute();
  for (const admin of admins) {
    await notifyUser(trx, organizationId, admin.id, input);
  }
}

/**
 * Única activity da Fase 3 (doc 10 §3) — roda periodicamente via Temporal Schedule
 * (`ensure-schedule.ts`), nunca via cron/polling do frontend. `withScheduler()` (packages/
 * db, novo nesta fase) é a única leitura de `organizations` fora de um tenant — enumera
 * todos os tenants para varrer; o resto roda sob `withTenant()` normal, por organização.
 *
 * Fase 21 (doc 12 §3, Tema 8) acrescentou 2 coisas ao MESMO sweep, sem tocar a regra de
 * reatribuição/alerta já existente (doc 12 §3 "Não inclui" desta fase): (a) Parte A — novo
 * `kind: 'fechamento_atrasado'` quando `expected_close_date` de uma oportunidade aberta já
 * passou, cria uma tarefa real (`origin: 'sistema'`, novo valor de `TASK_ORIGINS`); (b) Parte
 * B — cada `sla_events` real (os 2 já existentes + o novo) agora também gera 1 notificação
 * real (`notifications`) para o dono da oportunidade, com fallback para todo `org_admin`
 * quando não há dono; (c) Parte C — progresso real em `job_runs` (organizações varridas).
 */
export async function runSlaSweep(): Promise<SlaSweepResult> {
  const db = getDb();
  // Fase 3: a varredura passa a carregar a configuração de SLA de cada organização — limites,
  // horário comercial, fuso e o liga/desliga de dias úteis (migration 0041).
  const organizations = await withScheduler(db, (trx) =>
    trx
      .selectFrom("organizations")
      .select([
        "id",
        "timezone",
        "sla_reassign_threshold_days as slaReassignThresholdDays",
        "sla_alert_threshold_days as slaAlertThresholdDays",
        "business_hours as businessHours",
        "business_days_only as businessDaysOnly",
      ])
      .execute(),
  );
  const jobRunId = await startJobRun(db, "sla_sweep", organizations.length);

  let reassignments = 0;
  let alerts = 0;
  let closingOverdueTasks = 0;

  try {
    for (const org of organizations) {
      // Fase 3 (A3/A4): limites e calendário DESTA organização, não do processo.
      const reassignThresholdDays = Number(
        org.slaReassignThresholdDays ?? FALLBACK_REASSIGN_THRESHOLD_DAYS,
      );
      const alertThresholdDays = Number(org.slaAlertThresholdDays ?? FALLBACK_ALERT_THRESHOLD_DAYS);

      await withTenant(db, { organizationId: org.id }, async (trx) => {
        /**
         * Feriados só são lidos quando a organização de fato conta em dias úteis — para uma
         * instalação com centenas de tenants, uma consulta extra por organização em algo que
         * ninguém ligou seria custo puro no sweep.
         */
        const holidays = org.businessDaysOnly
          ? await trx
              .selectFrom("organization_holidays")
              .select(["holiday_date as holidayDate", "recurring_yearly as recurringYearly"])
              .execute()
          : [];
        const calendar: BusinessCalendar = {
          businessDaysOnly: org.businessDaysOnly,
          businessHours: (org.businessHours ?? {}) as BusinessHours,
          holidays: holidays as unknown as HolidayRow[],
          timezone: org.timezone,
        };

        /**
         * O pré-filtro em SQL continua em DIAS CORRIDOS de propósito: em dias úteis o mesmo
         * intervalo cobre sempre um número maior ou igual de dias corridos, então filtrar por
         * `alertThresholdDays` corridos nunca descarta uma oportunidade que a contagem em dias
         * úteis consideraria vencida. É um filtro conservador (pode trazer linhas a mais, nunca a
         * menos) e o corte exato acontece abaixo, com o calendário da organização.
         */
        const stalled = await trx
          .selectFrom("opportunities")
          .select([
            "id",
            "name",
            "owner_user_id as ownerUserId",
            "last_contact_at as lastContactAt",
          ])
          .where("status", "=", "aberta")
          .where(
            sql<boolean>`last_contact_at < now() - (${alertThresholdDays} || ' days')::interval`,
          )
          .$call(whereOpportunityNotDeleted)
          .execute();

        for (const opportunity of stalled) {
          const daysSinceLastContact = elapsedDays(
            new Date(opportunity.lastContactAt),
            new Date(),
            calendar,
          );
          // Com dias úteis ligado, o pré-filtro em dias corridos pode ter trazido uma
          // oportunidade que ainda não venceu (fim de semana/feriado no meio) — descarta aqui.
          if (daysSinceLastContact < alertThresholdDays) continue;
          const opportunityRoute = `/app/opportunities?q=${encodeURIComponent(opportunity.name)}`;

          if (daysSinceLastContact > reassignThresholdDays) {
            const alreadyReassigned = await trx
              .selectFrom("sla_events")
              .select("id")
              .where("opportunity_id", "=", opportunity.id)
              .where("kind", "=", "reatribuicao")
              .where("created_at", ">", opportunity.lastContactAt)
              .executeTakeFirst();

            if (!alreadyReassigned && opportunity.ownerUserId) {
              const owner = await trx
                .selectFrom("users")
                .select("team_id as teamId")
                .where("id", "=", opportunity.ownerUserId)
                .executeTakeFirst();
              const team = owner?.teamId
                ? await trx
                    .selectFrom("teams")
                    .select("manager_user_id as managerUserId")
                    .where("id", "=", owner.teamId)
                    .executeTakeFirst()
                : undefined;
              const managerUserId = team?.managerUserId;
              // AUD-CMCRM-004: gestor que não está ativo (inativo, removido, convite pendente) não
              // recebe a oportunidade — ela vai para a fila sem dono (owner NULL), não fica com o dono atual.
              const manager = managerUserId
                ? await trx
                    .selectFrom("users")
                    .select("status")
                    .where("id", "=", managerUserId)
                    .executeTakeFirst()
                : undefined;
              const managerAtivo = manager?.status === "ativo";
              const newOwnerId = managerUserId ? (managerAtivo ? managerUserId : null) : undefined;
              if (managerUserId && !managerAtivo && managerUserId !== opportunity.ownerUserId) {
                logger.info(
                  { organizationId: org.id, opportunityId: opportunity.id },
                  "sla: gestor da equipe não está ativo; oportunidade vai para a fila sem dono",
                );
              }

              if (newOwnerId !== undefined && newOwnerId !== opportunity.ownerUserId) {
                await trx
                  .updateTable("opportunities")
                  .set({ owner_user_id: newOwnerId })
                  .where("id", "=", opportunity.id)
                  .execute();
                await trx
                  .insertInto("sla_events")
                  .values({
                    organization_id: org.id,
                    opportunity_id: opportunity.id,
                    kind: "reatribuicao",
                    days_since_last_contact: daysSinceLastContact,
                    previous_owner_user_id: opportunity.ownerUserId,
                    new_owner_user_id: newOwnerId,
                    detail: newOwnerId
                      ? `reatribuída ao gestor da equipe após ${daysSinceLastContact} dias sem contato (limite: ${reassignThresholdDays})`
                      : `devolvida à fila sem dono (gestor da equipe não está ativo) após ${daysSinceLastContact} dias sem contato (limite: ${reassignThresholdDays})`,
                  })
                  .execute();
                reassignments += 1;
                if (newOwnerId) {
                  await notifyUser(trx, org.id, newOwnerId, {
                    kind: "sla",
                    title: `Oportunidade reatribuída: ${opportunity.name}`,
                    body: `Reatribuída a você após ${daysSinceLastContact} dias sem contato.`,
                    route: opportunityRoute,
                    sourceTable: "sla_events",
                    sourceId: opportunity.id,
                  });
                }
              }
            }
          }

          const alreadyAlerted = await trx
            .selectFrom("sla_events")
            .select("id")
            .where("opportunity_id", "=", opportunity.id)
            .where("kind", "=", "alerta_sla")
            .where("created_at", ">", opportunity.lastContactAt)
            .executeTakeFirst();

          if (!alreadyAlerted) {
            await trx
              .insertInto("sla_events")
              .values({
                organization_id: org.id,
                opportunity_id: opportunity.id,
                kind: "alerta_sla",
                days_since_last_contact: daysSinceLastContact,
                previous_owner_user_id: opportunity.ownerUserId,
                new_owner_user_id: opportunity.ownerUserId,
                detail: `${daysSinceLastContact} dias sem contato (limite: ${alertThresholdDays})`,
              })
              .execute();
            alerts += 1;
            if (opportunity.ownerUserId) {
              await notifyUser(trx, org.id, opportunity.ownerUserId, {
                kind: "sla",
                title: `Alerta de SLA: ${opportunity.name}`,
                body: `${daysSinceLastContact} dias sem contato (limite: ${alertThresholdDays}).`,
                route: opportunityRoute,
                sourceTable: "sla_events",
                sourceId: opportunity.id,
              });
            } else {
              await notifyOrgAdmins(trx, org.id, {
                kind: "sla",
                title: `Alerta de SLA: ${opportunity.name}`,
                body: `${daysSinceLastContact} dias sem contato (limite: ${alertThresholdDays}), sem dono atribuído.`,
                route: opportunityRoute,
                sourceTable: "sla_events",
                sourceId: opportunity.id,
              });
            }
          }
        }

        // --- Parte A (Fase 21): fechamento atrasado ---------------------------------------
        // Dedupe pelo mesmo raciocínio de `reatribuicao`/`alerta_sla` acima: um evento
        // `'fechamento_atrasado'` já gravado DEPOIS da data de fechamento estimada atual conta
        // como "já tratado" — se o dono adiar a data (`expected_close_date` para o futuro), a
        // oportunidade sai da consulta abaixo naturalmente (WHERE já exige data no passado).
        const hoje = diaDaOrganizacao(org.timezone);
        const closingOverdue = await trx
          .selectFrom("opportunities")
          .select([
            "id",
            "name",
            "owner_user_id as ownerUserId",
            "company_id as companyId",
            "expected_close_date as expectedCloseDate",
          ])
          .where("status", "=", "aberta")
          .where("expected_close_date", "is not", null)
          .where(sql<boolean>`expected_close_date < ${hoje}::date`)
          .$call(whereOpportunityNotDeleted)
          .execute();

        for (const opportunity of closingOverdue) {
          if (!opportunity.expectedCloseDate) continue;
          const alreadyFlagged = await trx
            .selectFrom("sla_events")
            .select("id")
            .where("opportunity_id", "=", opportunity.id)
            .where("kind", "=", "fechamento_atrasado")
            .where("created_at", ">", new Date(opportunity.expectedCloseDate))
            .executeTakeFirst();
          if (alreadyFlagged) continue;

          const daysOverdue = diasDeAtrasoDoFechamento(opportunity.expectedCloseDate, hoje);
          const opportunityRoute = `/app/opportunities?q=${encodeURIComponent(opportunity.name)}`;

          await trx
            .insertInto("sla_events")
            .values({
              organization_id: org.id,
              opportunity_id: opportunity.id,
              kind: "fechamento_atrasado",
              days_overdue: daysOverdue,
              previous_owner_user_id: opportunity.ownerUserId,
              new_owner_user_id: opportunity.ownerUserId,
              detail: `data de fechamento estimada (${fechamentoEmPortugues(opportunity.expectedCloseDate)}) ${daysOverdue} dia(s) no passado`,
            })
            .execute();

          const task = await trx
            .insertInto("tasks")
            .values({
              organization_id: org.id,
              title: `Revisar fechamento atrasado: ${opportunity.name}`,
              description: `Data de fechamento estimada (${fechamentoEmPortugues(opportunity.expectedCloseDate)}) já passou há ${daysOverdue} dia(s) — oportunidade continua aberta.`,
              assignee_user_id: opportunity.ownerUserId,
              priority: "alta",
              company_id: opportunity.companyId,
              opportunity_id: opportunity.id,
              origin: "sistema",
            })
            .returning(["id"])
            .executeTakeFirstOrThrow();
          closingOverdueTasks += 1;

          if (opportunity.ownerUserId) {
            await notifyUser(trx, org.id, opportunity.ownerUserId, {
              kind: "sla",
              title: `Fechamento atrasado: ${opportunity.name}`,
              body: `Tarefa real criada — ${daysOverdue} dia(s) após a data de fechamento estimada.`,
              route: opportunityRoute,
              sourceTable: "tasks",
              sourceId: task.id,
            });
          } else {
            await notifyOrgAdmins(trx, org.id, {
              kind: "sla",
              title: `Fechamento atrasado: ${opportunity.name}`,
              body: `Tarefa real criada — ${daysOverdue} dia(s) após a data de fechamento estimada, sem dono atribuído.`,
              route: opportunityRoute,
              sourceTable: "tasks",
              sourceId: task.id,
            });
          }
        }
      });
      await advanceJobRun(db, jobRunId, `${org.id}`);
    }
  } catch (err) {
    await finishJobRun(
      db,
      jobRunId,
      "falhou",
      err instanceof Error ? err.message : "falha desconhecida no sweep de SLA",
    );
    throw err;
  }

  await finishJobRun(db, jobRunId, "concluido");
  return { organizationsScanned: organizations.length, reassignments, alerts, closingOverdueTasks };
}

// =============================================================================================
// Fase 6 (doc 10 §3): módulos `documents`/`meetings`, cada um dono das próprias tabelas (doc 10
// §2 item 3). Pipeline real de processamento de documento (storage → scan ClamAV real →
// extração PDF real → chunking → embeddings reais) e de reunião (transcrição real → briefing
// real via LLM) — ambos via a MESMA instalação de produção do Temporal já em uso desde a Fase
// 3, task queue `cmcrm-prod-crm`, nunca um segundo cluster/worker (doc 10 §3 Fase 6).
//
// Diferente do scaffold do Spike 10 (ADR 0010), que passava o arquivo inteiro em base64 pelo
// input do workflow: aqui `apps/api` já grava o arquivo em disco SINCRONAMENTE no handler do
// upload (gravação local rápida, não é o trabalho "longo") e só então inicia o workflow com a
// `storage_key` — o worker roda no MESMO host (doc 10 §2 item 2, topologia dedicada de host
// único, ADR 0012), lendo o mesmo `FILESYSTEM_STORAGE_ROOT` compartilhado. Evita depender do
// limite de payload de mensagem do Temporal para arquivos maiores — decisão registrada nesta
// fase (doc 10 §6), não prevista no spike (que não precisou pensar em topologia de deploy).
// =============================================================================================

function getStorageRoot(): string {
  const root = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!root)
    throw new Error(
      "FILESYSTEM_STORAGE_ROOT ausente (worker do Temporal precisa do mesmo .env de apps/api)",
    );
  return root;
}

/**
 * Fase 4 do doc 14 (D11) — `requireOpenAiKey` NÃO existe mais, e a remoção é o ponto.
 *
 * Ela devolvia `process.env.OPENAI_API_KEY` e era usada por cinco caminhos que falavam direto com
 * a OpenAI. Cada um deles gastava dinheiro que não gerava linha em `ai_proxy_usage_logs` do
 * CMSaaS — o painel de lá mostrava US$ 0,0029 do botão de teste enquanto o produto tinha gasto
 * US$ 0,079 de verdade. O dono resolveu isso com uma regra categórica em 23/08/2026: toda chamada
 * de IA passa pelo CMSaaS.
 *
 * Esta função é o que sobrou no lugar: o endereço e a credencial do gateway, relidos POR EXECUÇÃO
 * (mesma disciplina de `resolveCmsaasApiKey`, sem cache de propósito — com cache, trocar a chave
 * pela tela valeria na API e não no worker, que é um processo longo).
 *
 * `natureza` é D16, e é o único parâmetro: decide o que acontece quando o CMSaaS não responde.
 * Ver o cabeçalho de `packages/ai-gateway/src/gateway.ts`.
 */
/**
 * Os modelos das tarefas de SISTEMA (as `sistema:*`), agora explícitos num lugar só.
 *
 * Estavam espalhados como literais dentro de cada chamada e repetidos na linha de `ai_runs` logo
 * abaixo dela — o mesmo nome escrito duas vezes por tarefa, que é como um deles vira mentira: a
 * chamada mudaria de modelo e a linha gravada continuaria dizendo o antigo. Com o proxy, o nome
 * do modelo também é o que precifica a chamada do lado do CMSaaS, então errá-lo deixou de ser um
 * detalhe de registro.
 */
const EMBEDDING_PROVIDER = "openai";
const EMBEDDING_MODEL = "text-embedding-3-small";
const TRANSCRICAO_PROVIDER = "openai";
const TRANSCRICAO_MODEL = "whisper-1";

/**
 * Identidade durável da operação para a reserva de saldo: a mesma em toda repetição da
 * Activity, ao contrário da chave de idempotência, que leva o número da tentativa.
 */
function operacaoDaActivity(): { operacao?: string; tentativa?: number } {
  try {
    const { workflowExecution, activityId, attempt } = Context.current().info;
    if (!workflowExecution) return {};
    return {
      operacao: `${workflowExecution.workflowId}/${workflowExecution.runId}/${activityId}`,
      tentativa: attempt,
    };
  } catch {
    return {}; // fora de uma Activity (teste direto de função).
  }
}

/**
 * Obra "Cobrança de IA à prova de reenvio", fase 1: `idempotencyKey` é gerada pelo WORKFLOW,
 * uma vez por chamada lógica, e chega no input da Activity — por isso é a mesma em todo retry
 * do Temporal. Ausente (workflow em voo de antes desta versão), o gateway sorteia uma por
 * chamada e o retry não fica coberto, mas nada quebra.
 */
async function opcoesDoGateway(
  natureza: NaturezaDaChamada,
  idempotencyKey?: string,
  organizationId?: string,
): Promise<GatewayOptions> {
  const baseUrl = process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01";
  const { apiKey } = await resolveCmsaasApiKey(getDb());
  if (!apiKey) {
    throw new Error(
      "A IA está indisponível: a chave da instalação no CMSaaS não está configurada. " +
        "Um administrador precisa cadastrá-la em Administração → Subscrição.",
    );
  }
  const antesDeChamar = organizationId ? contadorDaExecucao(getDb(), organizationId) : undefined;
  return {
    baseUrl,
    apiKey,
    natureza,
    reservarSaldo: reservadorDeSaldoDeIa(getDb(), organizationId, operacaoDaActivity()),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(antesDeChamar ? { antesDeChamar } : {}),
  };
}

/** 409 do proxy (chave já vista) é definitivo: vira falha NÃO retentável em vez de gastar as tentativas do Temporal. */
async function comConflitoDefinitivo<T>(chamada: () => Promise<T>): Promise<T> {
  try {
    return await chamada();
  } catch (err) {
    if (err instanceof LimiteDeChamadasDeIaError)
      throw ApplicationFailure.create({ message: err.message, type: err.name, nonRetryable: true });
    if (err instanceof RecusaDeSaldoError)
      throw ApplicationFailure.create({ message: err.message, type: err.name, nonRetryable: true });
    if (err instanceof GatewayConflitoDeIdempotenciaError)
      throw ApplicationFailure.create({
        message: err.message,
        type: "IdempotencyConflict",
        nonRetryable: true,
      });
    throw err;
  }
}

// --- documents ---------------------------------------------------------------------------

export interface ScanDocumentInput {
  organizationId: string;
  storageKey: string;
}

/**
 * Scan REAL via `clamd` (serviço `clamav` do compose, protocolo INSTREAM por TCP) — nunca uma
 * simulação (doc 00 §5 regra 7). Diferente do atalho do spike (checagem de string EICAR
 * embutida, ADR 0010 §4.3): aqui o `clamd` é um serviço persistente de produção, mesma
 * disciplina de uptime dos demais `cmcrm-prod-*`/`cmcrm-dedicated-*`.
 *
 * Achado 23/09/2026: até aqui isto era `docker cp`/`docker exec` contra um container
 * (`CLAMAV_CONTAINER_NAME`) — exigia dar ao worker o CLI do Docker E o socket do host, e o
 * container nunca era declarado em nenhum compose de instalação. TCP evita as duas coisas: o
 * `clamd` já escuta a porta por padrão, e o worker só precisa alcançá-lo pela rede (ver
 * `clamav-network-scan.ts`).
 */
export async function scanDocumentActivity(input: ScanDocumentInput): Promise<ScanResult> {
  const host = process.env.CLAMAV_HOST || "clamav";
  const port = Number(process.env.CLAMAV_PORT) || 3310;
  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
  return scanWithClamav(host, port, data);
}

export interface ExtractAndChunkDocumentResult {
  numPages: number;
  numChunks: number;
  note: string | null;
  /** Só em resultado gravado por uma versão anterior, que devolvia o texto pelo Temporal. */
  chunks?: ReturnType<typeof chunkDocument>;
}

/** Pulso para o Temporal notar a queda do worker no meio de uma leitura longa. */
function manterPulso(): () => void {
  const timer = setInterval(() => {
    try {
      activityContext.current().heartbeat();
    } catch {
      // chamada fora de uma Activity (teste): não há a quem avisar
    }
  }, 10_000);
  return () => clearInterval(timer);
}

async function gravarTrechos(
  trx: Transaction<Database>,
  organizationId: string,
  documentId: string,
  chunks: ReturnType<typeof chunkDocument>,
): Promise<void> {
  for (let inicio = 0; inicio < chunks.length; inicio += 500) {
    await trx
      .insertInto("document_chunks")
      .values(
        chunks.slice(inicio, inicio + 500).map((chunk) => ({
          organization_id: organizationId,
          document_id: documentId,
          chunk_index: chunk.index,
          page: chunk.page,
          start_offset: chunk.startOffset,
          end_offset: chunk.endOffset,
          text: chunk.text,
        })),
      )
      .onConflict((oc) => oc.columns(["document_id", "chunk_index"]).doNothing())
      .execute();
  }
}

/**
 * Leitura local (ver `text-extraction.ts`) + chunking. Grava o texto aqui mesmo, numa única
 * transação: ou o documento inteiro, ou nada. Uma retomada que encontra o texto gravado não lê de
 * novo nem duplica.
 */
export async function extractAndChunkDocumentActivity(
  input: ScanDocumentInput,
): Promise<ExtractAndChunkDocumentResult> {
  const db = getDb();
  const escopo = { organizationId: input.organizationId };
  const lido = await withTenant(db, escopo, async (trx) => {
    const doc = await trx
      .selectFrom("documents")
      .select(["id", "checksum_sha256", "num_pages", "error_message"])
      .where("storage_key", "=", input.storageKey)
      .executeTakeFirstOrThrow();
    const trechos = await trx
      .selectFrom("document_chunks")
      .select((eb) => eb.fn.countAll<string>().as("total"))
      .where("document_id", "=", doc.id)
      .executeTakeFirstOrThrow();
    return { doc, total: Number(trechos.total) };
  });
  const { doc } = lido;
  if (lido.total > 0) {
    return { numPages: doc.num_pages ?? 0, numChunks: lido.total, note: doc.error_message };
  }

  const parar = manterPulso();
  try {
    const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
    // Os bytes lidos têm de ser os que foram recebidos.
    if (
      doc.checksum_sha256 &&
      createHash("sha256").update(data).digest("hex") !== doc.checksum_sha256
    ) {
      throw ApplicationFailure.nonRetryable("O arquivo mudou depois do envio.", "ArquivoRecusado");
    }
    const extracted = await extractDocumentText(data).catch((err: unknown) => {
      if (err instanceof DocumentRefused) {
        throw ApplicationFailure.nonRetryable(err.message, "ArquivoRecusado");
      }
      throw err;
    });
    const chunks = chunkDocument(extracted, DEFAULT_CHUNKING_OPTIONS);
    await withTenant(db, escopo, async (trx) => {
      await gravarTrechos(trx, input.organizationId, doc.id, chunks);
      await trx
        .updateTable("documents")
        .set({
          num_pages: extracted.numPages,
          num_chunks: chunks.length,
          error_message: extracted.note,
        })
        .where("id", "=", doc.id)
        .execute();
    });
    return { numPages: extracted.numPages, numChunks: chunks.length, note: extracted.note };
  } finally {
    parar();
  }
}

export interface EmbedDocumentChunksResult {
  embeddedChunks: number;
  totalCostUsd: number;
}

/**
 * Embeddings reais via OpenAI `text-embedding-3-small` (ADR 0010 §4.6), mesma credencial do Spike 5.
 *
 * 23/09 (demo, QUARTA CAMADA): os vetores NÃO voltam mais pelo Temporal — um edital gerava 6,3 MB
 * de `vectors`, acima do teto de mensagem gRPC do Temporal (4 MB), e a activity terminava sem
 * conseguir DEVOLVER o resultado (`ResourceExhausted`), deixando o workflow pendurado e o
 * documento eternamente em "processando". O Temporal orquestra, não transporta dado grande: esta
 * activity agora GRAVA os vetores em `document_chunks` ela mesma (mesmo destino que
 * `persistDocumentResultActivity` já usava) e devolve só contagem/custo.
 */
export async function embedDocumentChunksActivity(input: {
  /** Só em execução iniciada por versão anterior (o texto vinha pelo Temporal). */
  chunks?: ReturnType<typeof chunkDocument>;
  organizationId: string;
  documentId: string;
  idempotencyKey?: string;
}): Promise<EmbedDocumentChunksResult> {
  const db = getDb();
  const escopo = { organizationId: input.organizationId };
  // R4-3-005: arquivo de reunião é lido aqui e não vai para a IA sem a pessoa pedir.
  const vinculo = await withTenant(db, escopo, (trx) =>
    trx
      .selectFrom("documents")
      .select("meeting_id")
      .where("id", "=", input.documentId)
      .executeTakeFirst(),
  );
  if (vinculo?.meeting_id) return { embeddedChunks: 0, totalCostUsd: 0 };
  // Sem `chunks` (o caminho atual), indexa o que está no banco e ainda não tem índice.
  const gravado = input.chunks
    ? []
    : await withTenant(db, escopo, (trx) =>
        trx
          .selectFrom("document_chunks")
          .select([
            "chunk_index as index",
            "page",
            "start_offset as startOffset",
            "end_offset as endOffset",
            "text",
            sql<boolean>`embedding is not null`.as("pronto"),
          ])
          .where("document_id", "=", input.documentId)
          .orderBy("chunk_index", "asc")
          .execute(),
      );
  const pendentes = input.chunks ?? gravado.filter((trecho) => !trecho.pronto);
  const prontos = gravado.length - gravado.filter((trecho) => !trecho.pronto).length;
  // Retomada depois de concluída: nada a pagar de novo.
  if (pendentes.length === 0) return { embeddedChunks: prontos, totalCostUsd: 0 };

  // Fase 2 (doc 14 §2 item 4): o custo de embeddings já era calculado e persistido na PRÓPRIA
  // linha do documento (`documents.total_embedding_cost_usd`), mas nunca no acumulado mensal
  // de IA — o painel de orçamento não o enxergava. Passa a registrar como execução de sistema.
  await assertAiAllowance(db, input.organizationId, "embeddings-documento");

  // Fase 4 do doc 14 (D18): esta chamada não tinha caminho pelo proxy até agora — o endpoint é
  // `/v1/embeddings` e devolve um VETOR, que nenhuma das três rotas de chat sabia transportar. A
  // rota nova é o que permite D11 valer aqui em vez de declarar exceção.
  //
  // Activity do Temporal, então `assincrono`: uma falha propaga e o retry do orquestrador cuida.
  //
  // 23/09 (demo): o endpoint recusa lote com mais de 512 itens ("Too big: expected array to have
  // <=512 items"), e um documento grande gera mais pedaços que isso. Dividimos em lotes de até
  // 500 (margem contra o teto de 512) e concatenamos os vetores na MESMA ORDEM dos pedaços — cada
  // vetor precisa continuar correspondendo ao pedaço certo do documento, senão a busca semântica
  // corrompe em silêncio.
  const TAMANHO_LOTE_EMBEDDINGS = 500;
  let indexados = 0;
  let inputTokensTotal = 0;
  let custoCobradoUsdTotal = 0;
  const chaveEfetiva = chaveDaTentativa(input.idempotencyKey);
  let limiteDeIa: unknown;
  // Cada lote é gravado assim que chega: a falha de um não faz pagar de novo os anteriores.
  const gravarLote = (trechos: typeof pendentes, vectors: number[][]) =>
    withTenant(db, escopo, async (trx) => {
      for (let i = 0; i < vectors.length; i++) {
        const chunk = trechos[i]!;
        // Gravado aqui, na activity que gera o vetor (pgvector exige o cast explícito).
        const vectorLiteral = `[${vectors[i]!.join(",")}]`;
        const indice = {
          embedding: sql<string>`${vectorLiteral}::vector`,
          embedding_model: "text-embedding-3-small",
        };
        await trx
          .insertInto("document_chunks")
          .values({
            organization_id: input.organizationId,
            document_id: input.documentId,
            chunk_index: chunk.index,
            page: chunk.page,
            start_offset: chunk.startOffset,
            end_offset: chunk.endOffset,
            text: chunk.text,
            ...indice,
          })
          .onConflict((oc) => oc.columns(["document_id", "chunk_index"]).doUpdateSet(indice))
          .execute();
      }
    });
  try {
    for (let inicio = 0; inicio < pendentes.length; inicio += TAMANHO_LOTE_EMBEDDINGS) {
      const trechos = pendentes.slice(inicio, inicio + TAMANHO_LOTE_EMBEDDINGS);
      const lote = trechos.map((c) => c.text);
      const resultado = await comConflitoDefinitivo(async () =>
        gerarEmbeddingsViaGateway(
          await opcoesDoGateway(
            "assincrono",
            chaveDoPasso(chaveEfetiva, `lote-${trechos[0]!.index}`),
            input.organizationId,
          ),
          { taskType: "sistema:embeddings-documento", texts: lote },
          { agentKey: "sistema:embeddings-documento", triggerType: "automation" },
        ),
      ).catch((err: unknown) => {
        // Bateu no limite: os lotes prontos já estão gravados; a falha sobe no fim.
        if (!(err instanceof ApplicationFailure && err.type === "LimiteDeChamadasDeIaError"))
          throw err;
        limiteDeIa = err;
        return null;
      });
      if (!resultado) break;
      // `assincrono` nunca devolve `ok: false` — ele lança. Este ramo existe para o dia em que alguém
      // mudar a natureza da chamada e não perceber que o retorno passou a poder ser falha.
      if (!resultado.ok) throw new Error(resultado.motivo);
      inputTokensTotal += resultado.dados.inputTokens;
      custoCobradoUsdTotal += resultado.custoCobradoUsd;
      await gravarLote(trechos, resultado.dados.vectors);
      indexados += resultado.dados.vectors.length;
    }
  } finally {
    // O que já foi cobrado entra no consumo mesmo que um lote seguinte falhe.
    if (indexados || limiteDeIa)
      await recordSystemAiRun(db, input.organizationId, {
        task: "embeddings-documento",
        targetType: "document",
        targetId: input.documentId,
        provider: EMBEDDING_PROVIDER,
        model: EMBEDDING_MODEL,
        tokensInput: inputTokensTotal,
        // O custo gravado passa a ser o COBRADO pelo CMSaaS, não o estimado por nós: é o que a
        // organização de fato paga, com o markup do plano dela dentro. Estimar por conta própria
        // daria dois números para a mesma chamada, e o do cliente seria o errado.
        costUsd: custoCobradoUsdTotal,
        summary: { chunks: indexados },
      });
  }
  if (limiteDeIa) throw limiteDeIa;

  return { embeddedChunks: prontos + indexados, totalCostUsd: custoCobradoUsdTotal };
}

/**
 * Fase 2 (doc 14 §2 item 13) — **OCR de CNPJ movido para Activity do Temporal**.
 *
 * Até esta fase o OCR rodava DENTRO do request HTTP (`CnpjEnrichmentService.extractFromDocument`,
 * chamado direto pelo controller): contrariava a regra do próprio repositório — "chamada a
 * provider de IA só dentro de Activity" (ADR 0005 §4 item 6) —, bloqueava a conexão por até 30
 * segundos, não tinha retry, não checava `ai_enabled` nem orçamento, e o custo não era medido
 * em lugar nenhum. Aqui ele ganha as quatro coisas de uma vez.
 *
 * O arquivo chega pelo storage (mesmo caminho de documentos/gravações) e é APAGADO ao final,
 * com sucesso ou com falha: o cartão CNPJ é documento do cliente e não há motivo para retê-lo
 * depois da extração (a decisão original de "nunca persistir o arquivo" continua valendo — só
 * passou a ser uma retenção de segundos, não zero).
 */
export interface ExtractCnpjFromImageInput {
  organizationId: string;
  runId: string;
  storageKey: string;
  mimeType: string;
  idempotencyKey?: string;
}

export interface ExtractCnpjFromImageResult {
  cnpj: string | null;
  tokensInput: number;
  tokensOutput: number;
  tokensCachedInput: number;
  costUsd: number;
}

export async function extractCnpjFromImageActivity(
  input: ExtractCnpjFromImageInput,
): Promise<ExtractCnpjFromImageResult> {
  const db = getDb();
  // Revisão de segurança da fase (Médio #2): o arquivo NÃO é apagado aqui. Apagar num
  // `finally` deixava o retry do Temporal inútil — a 2ª tentativa falhava com `ENOENT`,
  // mascarando a causa real (um 429 do provedor) e expondo o caminho absoluto do storage na
  // mensagem de erro mostrada ao usuário. A exclusão passou para o caminho TERMINAL
  // (`finishCnpjOcrRunActivity`), que roda uma única vez, com sucesso ou com falha definitiva.
  await assertAiAllowance(db, input.organizationId, "ocr-cnpj");
  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
  const { cnpj, usage } = await comConflitoDefinitivo(async () =>
    extractCnpjFromImage(
      await opcoesDoGateway(
        "assincrono",
        chaveDaTentativa(input.idempotencyKey),
        input.organizationId,
      ),
      data,
      input.mimeType,
    ),
  );
  return {
    cnpj,
    tokensInput: usage.inputTokens,
    tokensOutput: usage.outputTokens,
    tokensCachedInput: usage.cachedInputTokens ?? 0,
    costUsd: usage.costUsd,
  };
}

/**
 * Fecha a execução de OCR na MESMA linha de `ai_runs` que a API criou ao aceitar o upload —
 * é essa linha que o `GET /cnpj-enrichment/extract/:runId` consulta. Uma única linha por
 * extração, com o custo real, em vez de uma linha de job e outra de custo.
 */
export interface FinishCnpjOcrRunInput {
  organizationId: string;
  runId: string;
  /** Chave do arquivo temporário a apagar — a exclusão acontece aqui, no caminho terminal (ver `extractCnpjFromImageActivity`). */
  storageKey?: string;
  cnpj: string | null;
  extraction?: Omit<ExtractCnpjFromImageResult, "cnpj"> | null;
  errorMessage?: string;
}

export async function finishCnpjOcrRunActivity(
  input: FinishCnpjOcrRunInput,
): Promise<{ status: string }> {
  const db = getDb();
  const costUsd = input.extraction?.costUsd ?? 0;
  const status = input.errorMessage ? "falha" : input.cnpj ? "concluido" : "sem_resultado";

  await finishAiRun(db, input.organizationId, input.runId, {
    status,
    output: { cnpj: input.cnpj, encontrou: Boolean(input.cnpj) },
    ...(input.extraction
      ? {
          tokensInput: input.extraction.tokensInput,
          tokensOutput: input.extraction.tokensOutput,
          tokensCachedInput: input.extraction.tokensCachedInput,
          // Fase 5 (P5-2A, decisão do dono 19/10/2026): quem escolhe o par para
          // `sistema:ocr-cnpj` é a curadoria do CMSaaS, não o CMCRM — gravar aqui um provider/
          // model fixo (herdado de quando a chamada falava direto com a OpenAI) tornou-se um
          // valor FALSO depois da conversão para `generate-json` (hoje fatura na Anthropic,
          // `ai_proxy_usage_logs` confirma `anthropic|claude-sonnet-5-5`). `null` é o mesmo
          // valor que qualquer execução anterior à migration 0039 já grava — os consumidores
          // (`ai-runs.service.ts`, `ai-billing-card.service.ts`) já tratam esse caso.
          provider: null,
          model: null,
          // r6i: o OCR sai pelo proxy (`generate-json`); `costUsd` é o `custoCobradoUsd`.
          pricingSource: PRICING_SOURCE_PROXY,
          costUsd,
        }
      : {}),
    ...(input.errorMessage ? { errorMessage: input.errorMessage.slice(0, 1000) } : {}),
  });

  // O cartão CNPJ é documento do cliente: retenção de segundos, nunca permanente. Melhor
  // esforço — se o worker morrer entre a extração e aqui, o arquivo fica órfão (registrado
  // como pendência: não há varredura de órfãos para o prefixo `cnpj-ocr`).
  if (input.storageKey) {
    await deleteObject(getStorageRoot(), input.organizationId, input.storageKey).catch(
      () => undefined,
    );
  }
  return { status };
}

export interface PersistDocumentResultInput {
  organizationId: string;
  documentId: string;
  status: "processado" | "infectado" | "falha";
  scanVerdict: ScanResult["verdict"];
  checksumSha256?: string;
  detectedMimeType?: string;
  numPages?: number;
  numChunks?: number;
  embeddedChunks?: number;
  totalEmbeddingCostUsd?: number;
  errorMessage?: string;
}

/**
 * Persiste o resultado real da pipeline (doc 10 §3 "ver o resultado da extração/embeddings
 * persistido") — só a linha de `documents`.
 *
 * 23/09 (demo, QUARTA CAMADA): esta activity DEIXOU de gravar `document_chunks`. Os vetores não
 * trafegam mais pelo Temporal (payload de 6,3 MB estourava o teto gRPC de 4 MB e deixava o
 * workflow pendurado, documento eternamente "processando"). Quem grava
 * `document_chunks.embedding` (cast explícito `::vector`, HNSW da migration 0008) agora é a
 * própria `embedDocumentChunksActivity`, no momento em que gera o vetor. Aqui só chegam números
 * pequenos (contagem, custo).
 */
export async function persistDocumentResultActivity(
  input: PersistDocumentResultInput,
): Promise<void> {
  const db = getDb();
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("documents")
      .set({
        status: input.status,
        scan_verdict: input.scanVerdict,
        // Bug real achado na F4 (validação ponta a ponta): sobrescrever sempre com `?? null`
        // zerava o hash gravado no upload sempre que este passo específico do pipeline não
        // recebia checksumSha256 de novo (nenhuma chamada do workflow o repassa). Documento
        // ficava permanentemente `enviavel: false` sem erro visível. Só grava a coluna quando
        // o valor realmente veio nesta chamada.
        ...(input.checksumSha256 !== undefined ? { checksum_sha256: input.checksumSha256 } : {}),
        // Sem valor nesta chamada, o tipo detectado no envio permanece.
        ...(input.detectedMimeType !== undefined
          ? { detected_mime_type: input.detectedMimeType }
          : {}),
        // Estado final: o agendador não precisa mais retomar este documento.
        dispatch_due_at: null,
        num_pages: input.numPages ?? null,
        num_chunks: input.numChunks ?? 0,
        embedded_chunks: input.embeddedChunks ?? 0,
        total_embedding_cost_usd: input.totalEmbeddingCostUsd ?? 0,
        error_message: redactData(input.errorMessage ?? null),
      })
      .where("id", "=", input.documentId)
      .execute();
  });
}

/**
 * F07: preenche o rascunho de oportunidade do arquivo enviado. A IA só sugere; nada é criado antes
 * de a pessoa confirmar. IA desligada, sem saldo ou fora do ar deixa o rascunho para preenchimento
 * manual. Devolve a nota a mostrar; documento que não é rascunho devolve `null` sem chamar a IA.
 */
export async function proposeOpportunityDraftActivity(input: {
  organizationId: string;
  documentId: string;
  idempotencyKey?: string;
}): Promise<{ note: string | null }> {
  const db = getDb();
  const escopo = { organizationId: input.organizationId };
  const lido = await withTenant(db, escopo, async (trx) => {
    const doc = await trx
      .selectFrom("documents")
      .select("id")
      .where("id", "=", input.documentId)
      .where("draft_state", "=", "analisando")
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!doc) return null;
    const chunks = await trx
      .selectFrom("document_chunks")
      .select(["page", "text"])
      .where("document_id", "=", input.documentId)
      .orderBy("chunk_index", "asc")
      .execute();
    const verticais = await trx
      .selectFrom("verticals")
      .select(["id", "name"])
      .where("is_active", "=", true)
      .orderBy("sort_order")
      .execute();
    const subs = await trx
      .selectFrom("subverticals")
      .select(["vertical_id", "name"])
      .where("is_active", "=", true)
      .orderBy("sort_order")
      .execute();
    return {
      chunks,
      catalogo: verticais.map((v) => ({
        name: v.name,
        subverticals: subs.filter((s) => s.vertical_id === v.id).map((s) => s.name),
      })),
    };
  });
  if (!lido) return { note: null };

  const gravar = async (fields: string | null, note: string | null) => {
    await withTenant(db, escopo, (trx) =>
      trx
        .updateTable("documents")
        .set({ draft_fields: fields, draft_state: fields ? "revisao" : "manual" })
        .where("id", "=", input.documentId)
        .where("draft_state", "=", "analisando")
        .execute(),
    );
    return { note };
  };
  const texto = lido.chunks.map((c) => c.text).join("\n\n");
  if (!texto.trim()) return gravar(null, "Sem texto legível: a IA não sugeriu campos.");

  try {
    await assertAiAllowance(db, input.organizationId, "enriquecimento-edital");
    const result = await comConflitoDefinitivo(async () =>
      extractDraft(
        await opcoesDoGateway(
          "assincrono",
          chaveDaTentativa(input.idempotencyKey),
          input.organizationId,
        ),
        texto,
        lido.catalogo,
      ),
    );
    await recordSystemAiRun(db, input.organizationId, {
      task: "enriquecimento-edital",
      targetType: "document",
      targetId: input.documentId,
      provider: ENRICHMENT_PROVIDER,
      model: ENRICHMENT_MODEL,
      tokensInput: result.usage.tokensInput,
      tokensOutput: result.usage.tokensOutput,
      costUsd: result.usage.costUsd,
      summary: { source: "rascunho-de-oportunidade", fields: Object.keys(result.fields) },
    });
    if (Object.keys(result.fields).length === 0)
      return gravar(null, "Nenhum campo com evidência suficiente: a IA não sugeriu valores.");
    return gravar(
      JSON.stringify({
        ...result.fields,
        evidence: result.evidence,
        locations: locateEvidence(result.evidence, lido.chunks),
      }),
      result.truncated
        ? "Análise parcial: só os primeiros 150 mil caracteres foram lidos pela IA."
        : null,
    );
  } catch (err) {
    console.warn("rascunho: a IA não concluiu", input.documentId, (err as Error).name);
    return gravar(null, "A IA não analisou o arquivo e não sugeriu valores.");
  }
}

export interface ProposeOpportunityEnrichmentInput {
  organizationId: string;
  documentId: string;
  idempotencyKey?: string;
}

export interface ProposeOpportunityEnrichmentResult {
  proposed: boolean;
  fields: string[];
}

/**
 * Ordem do dono, 23/09/2026: "com a analise do edital ele deve enriquecer a oportunidade com as
 * informacoes, incluindo as que vao ser enviadas ao pre-sales". Chamada no fim de
 * `documentProcessingWorkflow` (só quando o documento persistido está vinculado a uma
 * oportunidade — `documents.opportunity_id`, nulo para documento avulso). Nunca escreve em
 * `opportunities`: grava uma linha por campo em `opportunity_enrichment_suggestions`
 * (migration 0086), `source: 'ia'`, para uma revisão humana decidir depois — ver ADR 0015 §6
 * para a tela de revisão, que fica fora do escopo desta fase.
 *
 * Sem oportunidade vinculada, ou sem texto extraído (`document_chunks` vazio — não deveria
 * acontecer para um documento `processado`, mas a Activity não assume), devolve
 * `proposed: false` sem gastar uma chamada de IA.
 */
export async function proposeOpportunityEnrichmentActivity(
  input: ProposeOpportunityEnrichmentInput,
): Promise<ProposeOpportunityEnrichmentResult> {
  const db = getDb();

  const documento = await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .selectFrom("documents")
      .innerJoin("opportunities", "opportunities.id", "documents.opportunity_id")
      .select([
        "documents.opportunity_id as opportunityId",
        "opportunities.name as opportunityName",
      ])
      .where("documents.id", "=", input.documentId)
      .where("documents.meeting_id", "is", null)
      .$call(whereOpportunityNotDeleted)
      .executeTakeFirst(),
  );
  if (!documento?.opportunityId) return { proposed: false, fields: [] };
  const opportunityId = documento.opportunityId;

  const chunks = await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .selectFrom("document_chunks")
      .select(["text"])
      .where("document_id", "=", input.documentId)
      .orderBy("chunk_index", "asc")
      .execute(),
  );
  // Mesmo teto de `PresalesService.rascunharFicha` (`TETO_DE_TEXTO_POR_DOCUMENTO`,
  // `presales.service.ts`) — mesma classe de chamada (texto já extraído, não o PDF de novo).
  const texto = chunks
    .map((c) => c.text)
    .join("\n\n")
    .slice(0, 300_000);
  if (!texto.trim()) return { proposed: false, fields: [] };

  await assertAiAllowance(db, input.organizationId, "enriquecimento-edital");

  const catalogo = await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const verticais = await trx
      .selectFrom("verticals")
      .select(["id", "name"])
      .where("is_active", "=", true)
      .orderBy("sort_order")
      .execute();
    const subs = await trx
      .selectFrom("subverticals")
      .select(["vertical_id", "name"])
      .where("is_active", "=", true)
      .orderBy("sort_order")
      .execute();
    return verticais.map((v) => ({
      name: v.name,
      subverticals: subs.filter((s) => s.vertical_id === v.id).map((s) => s.name),
    }));
  });

  const { campos, usage } = await comConflitoDefinitivo(async () =>
    extractOpportunityEnrichment(
      await opcoesDoGateway(
        "assincrono",
        chaveDaTentativa(input.idempotencyKey),
        input.organizationId,
      ),
      {
        opportunityName: documento.opportunityName,
        text: texto,
        catalogo,
      },
    ),
  );

  const linhas = Object.entries(campos).filter(
    (par): par is [string, string] => typeof par[1] === "string" && par[1].length > 0,
  );

  const aiRunId = await recordSystemAiRun(db, input.organizationId, {
    task: "enriquecimento-edital",
    targetType: "opportunity",
    targetId: opportunityId,
    provider: ENRICHMENT_PROVIDER,
    model: ENRICHMENT_MODEL,
    tokensInput: usage.inputTokens,
    tokensOutput: usage.outputTokens,
    costUsd: usage.costUsd,
    summary: { fields: linhas.map(([campo]) => campo) },
  });

  if (linhas.length === 0) return { proposed: false, fields: [] };

  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    // Decisão do dono C2-4 (Fase 2, tarefa C2): a sugestão nova supera as pendentes
    // anteriores do MESMO campo — sem isto, uma sugestão `sugerido` de um edital antigo nunca
    // revisado continuaria lado a lado com a nova, para sempre (achado do mapa funcional,
    // item d). Roda ANTES do insert, na mesma transação do INSERT: nunca duas sugestões
    // `sugerido` simultâneas do mesmo campo.
    await trx
      .updateTable("opportunity_enrichment_suggestions")
      .set({ status: "superada" })
      .where("opportunity_id", "=", opportunityId)
      .where(
        "field",
        "in",
        // 0174: vertical nova também supera a subvertical pendente da anterior.
        linhas.flatMap(([field]) => (field === "vertical" ? [field, "subvertical"] : [field])),
      )
      .where("status", "=", "sugerido")
      .execute();

    await trx
      .insertInto("opportunity_enrichment_suggestions")
      .values(
        linhas.map(([field, value]) => ({
          organization_id: input.organizationId,
          opportunity_id: opportunityId,
          document_id: input.documentId,
          field,
          value,
          model: ENRICHMENT_MODEL,
          ai_run_id: aiRunId,
        })),
      )
      .execute();
  });

  return { proposed: true, fields: linhas.map(([campo]) => campo) };
}

export interface PersistMessageAttachmentScanResultInput {
  organizationId: string;
  opportunityId: string;
  attachmentId: string;
  status: "limpo" | "infectado" | "falha";
  scanVerdict: ScanResult["verdict"];
  errorMessage?: string;
}

/**
 * F5 (mensageria interna Comercial↔PreSales) — persiste o veredito do scan do anexo de
 * mensagem. Só atualiza `status`/`scan_verdict`/`error_message`: `checksum_sha256` é gravado
 * uma única vez no INSERT (via `putObject`, no `OpportunityMessagingService`) e esta activity
 * NUNCA o toca — mesma lição do bug real corrigido em `persistDocumentResultActivity` acima
 * (sobrescrever com `?? null` numa chamada que nunca recebe o valor de novo zerava o hash
 * gravado no upload). Aqui a classe inteira do bug é evitada por desenho: a coluna não aparece
 * no `.set()`.
 */
export async function persistMessageAttachmentScanResultActivity(
  input: PersistMessageAttachmentScanResultInput,
): Promise<void> {
  const db = getDb();
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("opportunity_message_attachments")
      .set({
        status: input.status,
        scan_verdict: input.scanVerdict,
        error_message: redactData(input.errorMessage ?? null),
      })
      .where("id", "=", input.attachmentId)
      .execute();
  });
  notificarApiDeAnexoEscaneado({
    organizationId: input.organizationId,
    opportunityId: input.opportunityId,
    attachmentId: input.attachmentId,
  });
}

// --- meetings -----------------------------------------------------------------------------

export interface TranscribeMeetingRecordingInput {
  organizationId: string;
  storageKey: string;
  declaredMimeType: string;
  /** Fase 2 — alvo real do custo registrado em `ai_runs` (doc 14 §2 item 4). */
  meetingId?: string | null;
  idempotencyKey?: string;
}

export interface TranscribeMeetingRecordingResult {
  text: string;
  provider: string;
  durationSeconds: number;
  costUsd: number;
}

/**
 * Transcrição REAL via OpenAI `whisper-1` — reconfirmado nesta fase que Deepgram Nova-3
 * (provider default decidido, com diarização) segue sem credencial em todo o ecossistema
 * (`cmcrm-dev-01`/`home-comercial-01`/`saasmanager-01`, mesmo protocolo das Fases 5/7, ADR
 * 0010 §5). `provider` gravado explicitamente na tabela `meetings` para nunca confundir com o
 * default — diarização e o provider default seguem pendentes de credencial Deepgram.
 */
export async function transcribeMeetingRecordingActivity(
  input: TranscribeMeetingRecordingInput,
): Promise<TranscribeMeetingRecordingResult> {
  // Fase 2 (doc 14 §2 item 4): permissão e orçamento verificados ANTES de mandar o áudio —
  // até aqui a transcrição rodava mesmo com a IA desligada na organização.
  const db = getDb();
  await assertAiAllowance(db, input.organizationId, "transcricao-reuniao");

  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);

  // Fase 4 do doc 14 (D18): a outra das duas que não tinham caminho pelo proxy. O endpoint é
  // `/v1/audio/transcriptions`, e a cobrança é POR MINUTO de áudio — a rota nova do CMSaaS
  // aprendeu essa forma de precificar junto com a rota em si.
  const resultado = await comConflitoDefinitivo(async () =>
    transcreverViaGateway(
      await opcoesDoGateway(
        "assincrono",
        chaveDaTentativa(input.idempotencyKey),
        input.organizationId,
      ),
      {
        taskType: "sistema:transcricao-reuniao",
        mimeType: input.declaredMimeType,
        base64Data: data.toString("base64"),
      },
      { agentKey: "sistema:transcricao-reuniao", triggerType: "automation" },
    ),
  );
  if (!resultado.ok) throw new Error(resultado.motivo);
  const { text, audioSeconds: durationSeconds } = resultado.dados;

  // Fase 2: `usage.costUsd` era calculado e devolvido, e ninguém gravava — o gasto real de
  // transcrição não existia em `ai_runs` nem no acumulado mensal. Fase 4: o custo passa a ser o
  // COBRADO pelo CMSaaS, que é o que a organização paga.
  await recordSystemAiRun(db, input.organizationId, {
    task: "transcricao-reuniao",
    targetType: "meeting",
    targetId: input.meetingId ?? null,
    provider: TRANSCRICAO_PROVIDER,
    model: TRANSCRICAO_MODEL,
    costUsd: resultado.custoCobradoUsd,
    summary: { durationSeconds, characters: text.length },
  });

  return {
    text,
    provider: `${TRANSCRICAO_PROVIDER}:${TRANSCRICAO_MODEL}`,
    durationSeconds,
    costUsd: resultado.custoCobradoUsd,
  };
}

export interface GenerateBriefingInput {
  title: string;
  attendeeNames: string[];
  transcript: string;
  /** Fase 2 (doc 14 §2 item 4) — sem a organização não havia como checar orçamento nem registrar o custo; era exatamente por isso que o briefing saía de graça no painel e caro na fatura. */
  organizationId: string;
  meetingId?: string | null;
  idempotencyKey?: string;
}

/** Briefing real via chamada direta à OpenAI Chat Completions (ADR 0010, doc 10 §3 Fase 6). */
export async function generateMeetingBriefingActivity(
  input: GenerateBriefingInput,
): Promise<{ summary: string; actionItems: string[] }> {
  const db = getDb();
  await assertAiAllowance(db, input.organizationId, "briefing-reuniao");

  // Fase 4 do doc 14 (D11): o briefing SEMPRE coube nas rotas antigas do proxy — é um
  // chat/completions com `response_format: json_object`, que é exatamente `generate-json`. O que
  // faltava não era caminho, era a decisão de usá-lo.
  const { briefing, usage } = await comConflitoDefinitivo(async () =>
    generateMeetingBriefing(
      await opcoesDoGateway(
        "assincrono",
        chaveDaTentativa(input.idempotencyKey),
        input.organizationId,
      ),
      input,
    ),
  );

  // Fase 2: o `usage` real (tokens de entrada/saída + custo) era simplesmente descartado aqui.
  await recordSystemAiRun(db, input.organizationId, {
    task: "briefing-reuniao",
    targetType: "meeting",
    targetId: input.meetingId ?? null,
    provider: "openai",
    model: BRIEFING_MODEL,
    tokensInput: usage.inputTokens,
    tokensOutput: usage.outputTokens,
    costUsd: usage.costUsd,
    summary: { actionItems: briefing.actionItems.length, summaryChars: briefing.summary.length },
  });

  return briefing;
}

export interface PersistMeetingResultInput {
  organizationId: string;
  meetingId: string;
  status: "processada" | "falha";
  transcriptText?: string;
  transcriptProvider?: string;
  briefingSummary?: string;
  briefingActionItems?: string[];
  errorMessage?: string;
}

export async function persistMeetingResultActivity(
  input: PersistMeetingResultInput,
): Promise<void> {
  const db = getDb();
  // Fase 7 do doc 14 — o gatilho que faltava: dispara o agente `reunioes` de verdade depois do
  // processamento real terminar, e SÓ quando terminou com sucesso (`status === 'processada'`)
  // — uma reunião com falha de scan/transcrição não tem conteúdo real para o agente ler. Só
  // dispara quando a reunião tem uma oportunidade real vinculada (o agente `reunioes` roda com
  // `targetType: 'opportunity'`; sem oportunidade, não há alvo real para propor nada).
  const opportunityIdForTrigger = await withTenant(
    db,
    { organizationId: input.organizationId },
    async (trx) => {
      await trx
        .updateTable("meetings")
        .set({
          status: input.status,
          transcript_text: input.transcriptText ?? null,
          transcript_provider: input.transcriptProvider ?? null,
          briefing_summary: input.briefingSummary ?? null,
          briefing_action_items: input.briefingActionItems ?? null,
          processing_error: redactData(input.errorMessage ?? null),
        })
        .where("id", "=", input.meetingId)
        .execute();

      if (input.status !== "processada") return null;
      const meeting = await trx
        .selectFrom("meetings")
        .select(["opportunity_id as opportunityId"])
        .where("id", "=", input.meetingId)
        .executeTakeFirst();
      return meeting?.opportunityId ?? null;
    },
  );

  if (opportunityIdForTrigger) {
    await triggerMeetingAgentRun(db, input.organizationId, opportunityIdForTrigger);
  }
}

// =============================================================================================
// Fase 7 (doc 10 §3): renovação real de watch/subscription (Google/Microsoft, ADR 0008/0009) e
// ingestão real disparada pelo webhook (Pub/Sub/Graph notifications, `integrations-webhook.
// controller.ts`). Sem credencial real provisionada em nenhum lugar do ecossistema (mesmo
// protocolo de checagem das Fases 5/6) — cada Activity abaixo faz a chamada real (nunca mock,
// doc 00 §5 regra 7) e absorve o erro real/visível em `integration_watches.last_renewal_error`
// (ou no resultado da ingestão), SEM propagar para o workflow — isso é deliberado: o workflow
// de renovação precisa continuar vivo (`continueAsNew`) mesmo com a credencial ausente, para
// que o critério de validação "renovação sobrevive a um restart do worker" (doc 10 §3) seja
// provável de verdade hoje, sem depender de nenhuma das outras duas credenciais.  A ÚNICA
// exceção que propaga é `GraphThrottledError` (ver `renewGraphSubscriptionActivity`) — sinal
// real do próprio Temporal (`ApplicationFailure.nextRetryDelay`, ADR 0009 §9), não um erro de
// configuração ausente.
// =============================================================================================

export interface GoogleWatchRenewalActivityInput {
  organizationId: string;
  connectionId: string;
}

export interface WatchRenewalActivityResult {
  expiresAtMs: number | null;
}

export async function renewGmailWatchActivity(
  input: GoogleWatchRenewalActivityInput,
): Promise<WatchRenewalActivityResult> {
  if (CORREIO_INTEGRADO_EM_REVISAO) return { expiresAtMs: null }; // o watch existente vence sozinho
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted) {
      await trx
        .updateTable("integration_watches")
        .set({
          last_renewal_error: "conexão Google sem refresh token (desconectada ou nunca conectada).",
        })
        .where("connection_id", "=", input.connectionId)
        .where("resource", "=", "gmail")
        .execute();
      return { expiresAtMs: null };
    }
    try {
      const config = loadGoogleOAuthEnvConfig();
      const topicName = process.env.GOOGLE_PUBSUB_TOPIC;
      if (!topicName)
        throw new Error("GOOGLE_PUBSUB_TOPIC ausente — necessário para o watch real do Gmail.");
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      const { expirationEpochMs } = await watchGmail(client, topicName);
      await trx
        .updateTable("integration_watches")
        .set({
          watch_expires_at: new Date(expirationEpochMs).toISOString(),
          last_renewed_at: new Date().toISOString(),
          last_renewal_error: null,
        })
        .where("connection_id", "=", input.connectionId)
        .where("resource", "=", "gmail")
        .execute();
      return { expiresAtMs: expirationEpochMs };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao renovar watch do Gmail.";
      await trx
        .updateTable("integration_watches")
        .set({ last_renewal_error: redactText(message) })
        .where("connection_id", "=", input.connectionId)
        .where("resource", "=", "gmail")
        .execute();
      return { expiresAtMs: null };
    }
  });
}

export async function renewCalendarWatchActivity(
  input: GoogleWatchRenewalActivityInput,
): Promise<WatchRenewalActivityResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    const watch = await trx
      .selectFrom("integration_watches")
      .select(["id", "client_state_encrypted as clientStateEncrypted"])
      .where("connection_id", "=", input.connectionId)
      .where("resource", "=", "google_calendar")
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted || !watch) return { expiresAtMs: null };
    try {
      const config = loadGoogleOAuthEnvConfig();
      const webhookUrl = process.env.GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL;
      if (!webhookUrl)
        throw new Error(
          "GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL ausente — necessário para o watch real do Calendar (exige túnel HTTPS público).",
        );
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      const channelToken = watch.clientStateEncrypted
        ? decryptSecret(watch.clientStateEncrypted)
        : randomUUID();
      const { expirationEpochMs } = await watchCalendar(client, {
        channelId: watch.id,
        webhookUrl,
        channelToken,
      });
      await trx
        .updateTable("integration_watches")
        .set({
          watch_expires_at: new Date(expirationEpochMs).toISOString(),
          last_renewed_at: new Date().toISOString(),
          last_renewal_error: null,
          client_state_encrypted: encryptSecret(channelToken),
        })
        .where("id", "=", watch.id)
        .execute();
      return { expiresAtMs: expirationEpochMs };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao renovar watch do Calendar.";
      await trx
        .updateTable("integration_watches")
        .set({ last_renewal_error: redactText(message) })
        .where("id", "=", watch.id)
        .execute();
      return { expiresAtMs: null };
    }
  });
}

export interface MicrosoftSubscriptionRenewalActivityInput {
  organizationId: string;
  connectionId: string;
  resource: "graph_mail" | "graph_calendar";
}

export async function renewGraphSubscriptionActivity(
  input: MicrosoftSubscriptionRenewalActivityInput,
): Promise<WatchRenewalActivityResult> {
  if (CORREIO_INTEGRADO_EM_REVISAO && input.resource === "graph_mail") return { expiresAtMs: null };
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted", "ms_tenant_id as msTenantId"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    const watch = await trx
      .selectFrom("integration_watches")
      .select([
        "id",
        "external_resource_id as externalResourceId",
        "client_state_encrypted as clientStateEncrypted",
      ])
      .where("connection_id", "=", input.connectionId)
      .where("resource", "=", input.resource)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted || !connection.msTenantId || !watch)
      return { expiresAtMs: null };
    try {
      const config = loadMicrosoftOAuthEnvConfig();
      const notificationUrl = process.env.MS_GRAPH_NOTIFICATION_PUBLIC_URL;
      if (!notificationUrl)
        throw new Error(
          "MS_GRAPH_NOTIFICATION_PUBLIC_URL ausente — necessário para a subscription real do Graph (exige túnel HTTPS público).",
        );
      const client = createMicrosoftConfidentialClient(config, connection.msTenantId);
      const { accessToken } = await refreshMicrosoftAccessToken(
        client,
        decryptSecret(connection.refreshTokenEncrypted),
      );

      if (watch.externalResourceId) {
        const renewed = await renewGraphSubscription(accessToken, watch.externalResourceId);
        await trx
          .updateTable("integration_watches")
          .set({
            watch_expires_at: renewed.expirationDateTime,
            last_renewed_at: new Date().toISOString(),
            last_renewal_error: null,
          })
          .where("id", "=", watch.id)
          .execute();
        return { expiresAtMs: Date.parse(renewed.expirationDateTime) };
      }

      const clientState = watch.clientStateEncrypted
        ? decryptSecret(watch.clientStateEncrypted)
        : randomUUID();
      const resourcePath = input.resource === "graph_mail" ? "/me/messages" : "/me/events";
      const created = await createGraphSubscription(
        accessToken,
        resourcePath,
        notificationUrl,
        clientState,
      );
      await trx
        .updateTable("integration_watches")
        .set({
          external_resource_id: created.id,
          client_state_encrypted: encryptSecret(clientState),
          watch_expires_at: created.expirationDateTime,
          last_renewed_at: new Date().toISOString(),
          last_renewal_error: null,
        })
        .where("id", "=", watch.id)
        .execute();
      return { expiresAtMs: Date.parse(created.expirationDateTime) };
    } catch (err) {
      if (err instanceof GraphThrottledError) {
        throw ApplicationFailure.create({ message: err.message, nextRetryDelay: err.retryAfterMs });
      }
      const message =
        err instanceof Error ? err.message : "Falha ao renovar subscription do Graph.";
      await trx
        .updateTable("integration_watches")
        .set({ last_renewal_error: redactText(message) })
        .where("id", "=", watch.id)
        .execute();
      return { expiresAtMs: null };
    }
  });
}

export interface IngestGoogleNotificationInput {
  organizationId: string;
  connectionId: string;
}

export interface IngestNotificationResult {
  messagesIngested: number;
  error?: string;
}

/**
 * PENDENTE de execução real (ADR 0008 §5): `gmail.users.history.list` a partir do `historyId`
 * da última sincronização, com dedup/reconciliação real (ADR 0008 §4.5/§4.6) persistindo em
 * `communications`/`communication_messages` (canal 'email', migration 0009) — sem uma
 * mensagem real chegando nesta instalação, não há `historyId` genuíno contra o qual provar
 * isso. `getGmailProfileEmailAddress` é a chamada real mínima possível hoje: prova que o
 * token (se existisse um real) seria de fato usado contra a Gmail API, nunca mockado.
 */
export async function ingestGoogleNotificationActivity(
  input: IngestGoogleNotificationInput,
): Promise<IngestNotificationResult> {
  if (CORREIO_INTEGRADO_EM_REVISAO) return { messagesIngested: 0 };
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted)
      return { messagesIngested: 0, error: "conexão Google sem refresh token." };
    try {
      const config = loadGoogleOAuthEnvConfig();
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      await getGmailProfileEmailAddress(client);
      return { messagesIngested: 0 };
    } catch (err) {
      return {
        messagesIngested: 0,
        error: err instanceof Error ? err.message : "Falha ao sincronizar Gmail.",
      };
    }
  });
}

export interface IngestMicrosoftNotificationInput {
  organizationId: string;
  connectionId: string;
  resource: "graph_mail" | "graph_calendar";
}

/** PENDENTE de execução real (ADR 0009 §5): `/delta` real com `@odata.deltaLink` persistido — mesma disciplina do Google acima. */
export async function ingestMicrosoftNotificationActivity(
  input: IngestMicrosoftNotificationInput,
): Promise<IngestNotificationResult> {
  if (CORREIO_INTEGRADO_EM_REVISAO && input.resource === "graph_mail")
    return { messagesIngested: 0 };
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted", "ms_tenant_id as msTenantId"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted || !connection.msTenantId)
      return { messagesIngested: 0, error: "conexão Microsoft sem refresh token." };
    try {
      const config = loadMicrosoftOAuthEnvConfig();
      const client = createMicrosoftConfidentialClient(config, connection.msTenantId);
      const { accessToken } = await refreshMicrosoftAccessToken(
        client,
        decryptSecret(connection.refreshTokenEncrypted),
      );
      const path = input.resource === "graph_mail" ? "/me/messages/delta" : "/me/events/delta";
      await graphGetDelta(accessToken, path);
      return { messagesIngested: 0 };
    } catch (err) {
      return {
        messagesIngested: 0,
        error: err instanceof Error ? err.message : "Falha ao sincronizar Microsoft Graph.",
      };
    }
  });
}

// =============================================================================================
// Fase 10 (doc 10 §3): `ai-agents` — execução real de agente. A chamada ao provider de IA
// (`runAgentToolLoop`, `./ai/agent-runtime.ts`) roda INTEIRAMENTE dentro desta Activity (ADR
// 0005 §4 item 6: "chamada a provider de IA só dentro de Activity do Temporal, nunca na
// função de workflow"). Owner de `ai_runs`/`approvals`/`approval_items`/`leads.
// ai_suggestion_pending`/`organizations.ai_current_month_usage_usd` PARA ESTE FLUXO — INSERT/
// UPDATE direto via Kysely (mesmo padrão de `persistDocumentResultActivity`/
// `persistMeetingResultActivity`, Fase 6), nunca via NestJS service de `apps/api` (processo
// separado, sem DI). Ver nota de arquitetura completa em `ai/agent-runtime.ts` e em
// `apps/api/src/modules/approvals/approvals.service.ts`.
// =============================================================================================

export interface RunAiAgentActivityInput {
  /** Chave da chamada lógica de IA (obra "Cobrança de IA à prova de reenvio"): gerada pelo workflow, igual em todo retry; cada passo do laço deriva a sua dela. */
  idempotencyKey?: string;
  runId: string;
  organizationId: string;
  agentKey: string;
  targetType: string | null;
  targetId: string | null;
  mode: "real" | "dry_run" | "teste_real";
  requestedByUserEmail: string;
  /** Fase 19 (doc 12 §3, Parte B) — prompt livre, só usado pelo agente `analise-ia`. Fase 20 (copiloto): também o texto do novo turno de uma conversa. */
  prompt: string | null;
  /** Fase 20 (copiloto flutuante) — conversa dona deste turno (`copilot_conversations.id`), só usada pelo agente `copiloto`; ao concluir com sucesso, esta Activity insere a mensagem real do assistente direto em `copilot_messages` (nunca deixa isso para o polling do NestJS). */
  conversationId?: string | null;
  /** Fase 20 (copiloto flutuante) — histórico real de turnos anteriores da mesma conversa, só usado pelo agente `copiloto`. */
  history?: Array<{ role: "user" | "assistant"; content: string }> | null;
  /**
   * Fase 1 do doc 20, entregável 4 — a conversa REAL que disparou o agente `comunicacao`.
   *
   * O gatilho sempre soube qual mensagem chegou; o que faltava era carregar essa informação
   * até quem lê e quem executa. Sem ela, tanto a tool de leitura quanto o executor caíam em
   * "a comunicação mais recente da empresa" (`last_message_at`), o que só coincidia com a
   * conversa certa enquanto o produto tinha um canal só. Com e-mail e WhatsApp ativos na
   * mesma empresa isso quebra de duas formas reais: o agente pode LER uma thread e o executor
   * ESCREVER em outra, e o executor roda no momento da APROVAÇÃO — que pode ser horas depois,
   * quando "a mais recente" já é outra.
   */
  communicationId?: string | null;
}

export interface RunAiAgentActivityResult {
  status: string;
}

interface FinishRunPatch {
  status: string;
  output?: unknown;
  evidence?: string | null;
  confidence?: number | null;
  tokensInput?: number;
  tokensOutput?: number;
  /** Fase 2 (migration 0039) — cache de prompt e proveniência real do custo. */
  tokensCachedInput?: number;
  tokensCacheWrite?: number;
  provider?: string | null;
  model?: string | null;
  pricingSource?: string;
  costUsd?: number;
  relatedApprovalId?: string;
  errorMessage?: string;
}

/**
 * Heartbeat → acumulador de orçamento (contrato f4-cmcrm-r6f). O `cycle_billed_cost_usd` do
 * CMSaaS é a verdade do ciclo e CORRIGE o acumulador em tempo real: para CIMA sempre; para BAIXO
 * só se nenhuma execução terminou/está em curso depois de `enviadoEm` (o instante ANTES do envio
 * do heartbeat) — uma chamada ainda não refletida no faturado não pode ser apagada. O faturado é
 * da INSTALAÇÃO; o acumulador é por organização, então só se aplica com exatamente uma
 * organização (instalação dedicada) — com várias, não há como repartir e o acumulador segue só
 * pelo incremento em tempo real. Nunca derruba o heartbeat.
 */
async function reconciliarOrcamentoComHeartbeat(
  db: Kysely<Database>,
  ciclo: unknown,
  enviadoEm: Date,
): Promise<void> {
  try {
    const organizacoes = await withScheduler(db, (trx) =>
      trx.selectFrom("organizations").select(["id"]).execute(),
    );
    if (organizacoes.length !== 1) return;
    const organizationId = organizacoes[0]!.id;
    const offlineNaoEnviado = await somaPendenteDoOutbox(db);
    await withTenant(db, { organizationId }, (trx) =>
      reconcileBudgetWithHeartbeat(
        trx,
        organizationId,
        ciclo,
        enviadoEm,
        new Date(),
        offlineNaoEnviado,
      ),
    );
  } catch (erro) {
    logger.warn(
      { erro: erro instanceof Error ? erro.message : String(erro) },
      "r6f: falha ao conciliar o acumulador de orçamento com o heartbeat",
    );
  }
}

/** Autonomia baseline por agente (espelha `apps/api/src/modules/ai-agents/agent-catalog.ts`, doc 01 §11.2) — usada quando a organização nunca editou o nível. */
const BASELINE_AUTONOMY_BY_AGENT: Record<string, string> = {
  "assistente-comercial": "automatico_informativo",
  comunicacao: "aprovacao_antes_envio",
  reunioes: "pacote_aprovacao",
  "inteligencia-oportunidade": "pacote_aprovacao",
  "qualidade-crm": "pacote_aprovacao",
  "gestor-comercial": "automatico_informativo",
  "inteligencia-conta": "automatico_informativo",
  "analise-ia": "automatico_informativo",
  copiloto: "automatico_informativo",
};

// =============================================================================================
// Fase 2 (doc 14 §2 item 4) — CUSTO DE IA QUE NÃO É DE AGENTE
//
// Achado do plano (§4.1 item 2): "Painel de orçamento de IA subestima o gasto — briefing,
// transcrição e OCR não são contabilizados". Era literal: `generateMeetingBriefingActivity`
// recebia `usage` de volta da OpenAI e retornava só o briefing; `transcribeMeetingRecording
// Activity` calculava `costUsd` e ninguém gravava; o OCR de CNPJ não media nada. Nenhum dos
// três checava `ai_enabled` nem o orçamento mensal — a organização podia estar com a IA
// desligada e continuar sendo cobrada por transcrição.
//
// As três (mais embeddings) passam a: (1) verificar permissão ANTES de chamar o provedor, e
// (2) gravar uma linha real em `ai_runs`, com `agent_key` reservado `sistema:<tarefa>`, que é
// o mesmo lugar de onde o painel de orçamento e o card de billing da Fase 3 leem.
// =============================================================================================

export type SystemAiTask =
  | "briefing-reuniao"
  | "transcricao-reuniao"
  | "ocr-cnpj"
  | "embeddings-documento"
  | "enriquecimento-edital"
  | "teste-ia";

/** Erro de política (IA desligada / orçamento estourado). Não é falha transitória: retentar não resolve. */
export class AiNotAllowedError extends Error {
  /**
   * `nonRetryable` (revisão de segurança da fase, Médio #2): IA desligada ou orçamento
   * estourado não deixa de ser verdade porque o Temporal tentou de novo — gastar 3 tentativas
   * nisso só atrasa a mensagem que o usuário precisa ler.
   */
  readonly nonRetryable = true;
  constructor(
    readonly reason: "ia_desativada" | "orcamento_excedido",
    message: string,
  ) {
    super(message);
    this.name = "AiNotAllowedError";
  }
}

/**
 * Mesmo controle que `runAiAgentActivity` já aplicava antes de chamar o modelo (doc 06 §11.6,
 * ADR 0005 §3.7) — agora compartilhado com as tarefas de sistema, que não o tinham. Inclui o
 * virada real do acumulado quando vira o ciclo de cobrança (`ai_current_month_key` guarda a chave do período).
 */
async function assertAiAllowance(
  db: Kysely<Database>,
  organizationId: string,
  task: SystemAiTask,
): Promise<void> {
  const org = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("organizations")
      .select(["ai_enabled as aiEnabled", "ai_monthly_budget_usd as monthlyBudgetUsd"])
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow(),
  );

  if (!org.aiEnabled) {
    throw new AiNotAllowedError(
      "ia_desativada",
      `IA desativada pela organização (organizations.ai_enabled=false) — tarefa '${task}' não executada`,
    );
  }

  // Período do orçamento = ciclo de cobrança do CMSaaS (fallback: mês civil); a virada refaz o acumulador.
  const { usageUsd: currentUsage } = await withTenant(db, { organizationId }, (trx) =>
    currentBudgetUsage(trx, organizationId),
  );
  const budget = Number(org.monthlyBudgetUsd);
  if (currentUsage >= budget) {
    throw new AiNotAllowedError(
      "orcamento_excedido",
      `orçamento de IA do ciclo (US$ ${budget.toFixed(2)}) já atingido — tarefa '${task}' não executada`,
    );
  }
}

/**
 * Grava a execução de sistema em `ai_runs` e soma ao acumulado mensal. É a única forma de o
 * painel de orçamento parar de mentir: sem esta linha, o dinheiro sai da fatura e não aparece
 * em lugar nenhum do produto.
 */
async function recordSystemAiRun(
  db: Kysely<Database>,
  organizationId: string,
  params: {
    task: SystemAiTask;
    targetType: string | null;
    targetId: string | null;
    provider: string;
    model: string;
    tokensInput?: number;
    tokensOutput?: number;
    tokensCachedInput?: number;
    costUsd: number;
    summary: Record<string, unknown>;
  },
): Promise<string> {
  const aiRunId = await withTenant(db, { organizationId }, (trx) =>
    trx
      .insertInto("ai_runs")
      .values(buildSystemAiRunRow(organizationId, params, new Date().toISOString()))
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );
  return aiRunId.id;
}

async function finishAiRun(
  db: Kysely<Database>,
  organizationId: string,
  runId: string,
  patch: FinishRunPatch,
): Promise<void> {
  await withTenant(db, { organizationId }, (trx) =>
    trx
      .updateTable("ai_runs")
      .set({
        status: patch.status,
        ...(patch.output !== undefined ? { output: JSON.stringify(patch.output) } : {}),
        ...(patch.evidence !== undefined ? { evidence: patch.evidence } : {}),
        ...(patch.confidence !== undefined
          ? { confidence: patch.confidence === null ? null : String(patch.confidence) }
          : {}),
        ...(patch.tokensInput !== undefined ? { tokens_input: patch.tokensInput } : {}),
        ...(patch.tokensOutput !== undefined ? { tokens_output: patch.tokensOutput } : {}),
        ...(patch.tokensCachedInput !== undefined
          ? { tokens_cached_input: patch.tokensCachedInput }
          : {}),
        ...(patch.tokensCacheWrite !== undefined
          ? { tokens_cache_write: patch.tokensCacheWrite }
          : {}),
        ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.pricingSource !== undefined ? { pricing_source: patch.pricingSource } : {}),
        ...(patch.costUsd !== undefined ? { cost_usd: String(patch.costUsd) } : {}),
        ...(patch.relatedApprovalId !== undefined
          ? { related_approval_id: patch.relatedApprovalId }
          : {}),
        ...(patch.errorMessage !== undefined
          ? { error_message: redactData(patch.errorMessage) }
          : {}),
        finished_at: new Date().toISOString(),
      })
      .where("id", "=", runId)
      .execute(),
  );
}

export interface FinishAiRunOnWorkflowFailureInput {
  organizationId: string;
  runId: string;
  errorMessage: string;
}

/**
 * Activity de fechamento terminal para `aiAgentRunWorkflow` (workflows.ts), no mesmo molde de
 * `finishCnpjOcrRunActivity`/`cnpjOcrWorkflow`: quando as tentativas de retry do Temporal se
 * esgotam após uma falha transitória em TODOS os provedores, a exceção sobe de
 * `runAiAgentActivity` sem que nenhum `finishAiRun` interno tenha gravado um status terminal —
 * a linha de `ai_runs` ficava em 'em_execucao' para sempre (achado real, 13/10/2026). O
 * workflow chama esta Activity no `catch`.
 *
 * Guarda de idempotência igual à de `runAiAgentActivity`: só grava se a linha ainda estiver
 * 'em_execucao' — nunca sobrescreve um status terminal que outra tentativa já tenha gravado.
 */
export async function finishAiRunOnWorkflowFailureActivity(
  input: FinishAiRunOnWorkflowFailureInput,
): Promise<{ status: string }> {
  const db = getDb();
  const existingRun = await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx.selectFrom("ai_runs").select(["status"]).where("id", "=", input.runId).executeTakeFirst(),
  );
  if (existingRun && existingRun.status !== "em_execucao") {
    return { status: existingRun.status };
  }
  await finishAiRun(db, input.organizationId, input.runId, {
    status: "falha",
    errorMessage: input.errorMessage.slice(0, 1000),
  });
  return { status: "falha" };
}

/**
 * Mesma janela de `ABANDONED_JOB_WINDOW_MS` (`apps/api/src/modules/jobs/jobs.service.ts`) —
 * duplicada de propósito (infra/temporal não é consumido como dependência de workspace de
 * apps/api, mesmo caso já registrado em `AiAgentRunWorkflowInput`). Fonte do conceito "isto
 * está abandonado" continua sendo aquele comentário (achado do dono, 24/09/2026); mantenha os
 * dois números em sincronia se um mudar.
 */
const AI_RUN_EXPIRATION_WINDOW_MS = 30 * 60_000;

let aiWorkflowClientPromise: Promise<WorkflowClient> | undefined;

function getAiWorkflowClient(): Promise<WorkflowClient> {
  if (!aiWorkflowClientPromise) {
    aiWorkflowClientPromise = Connection.connect({
      address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
    }).then(
      (connection) =>
        new WorkflowClient({
          connection,
          namespace: process.env.TEMPORAL_NAMESPACE ?? "default",
        }),
    );
  }
  return aiWorkflowClientPromise;
}

interface AiAgentRunWorkflowStatus {
  status: string;
}

/**
 * `workflowId` determinístico idêntico ao de `AiAgentsTemporalClientService.startRun`
 * (apps/api) — mantenha os dois em sincronia. `null` = workflow não encontrado (história
 * expirada na retenção do Temporal, ou nunca chegou a existir).
 */
async function describeAiAgentRunWorkflow(runId: string): Promise<AiAgentRunWorkflowStatus | null> {
  const client = await getAiWorkflowClient();
  try {
    const description = await client.getHandle(`ai-agent-run-${runId}`).describe();
    return { status: description.status.name };
  } catch {
    return null;
  }
}

export interface ExpireStuckAiRunsResult {
  checked: number;
  expired: number;
  skippedStillRunning: number;
}

export interface ExpireStuckAiRunsDeps {
  /** Injeção só para teste — produção nunca define isto, usa a conexão real ao Temporal. */
  describeWorkflow?: (runId: string) => Promise<AiAgentRunWorkflowStatus | null>;
}

/**
 * CMCRM-008 (QA E2E 08/11/2026) — alvo do Schedule `cmcrm-ai-run-expiration`
 * (`ensure-ai-run-expiration-schedule.ts`).
 *
 * `ai_runs` nasce 'em_execucao' e só fecha quando o worker conclui e escreve de volta
 * (`finishAiRun`). `finishAiRunOnWorkflowFailureActivity` (13/10/2026, achado real) já fecha o
 * caso comum — retry esgotado DENTRO do próprio workflow, que ainda está de pé para rodar o
 * próprio `catch`. O que falta é o caso em que o WORKER morre (container reciclado, OOM,
 * incidente) antes de chegar lá: nada mais reconcilia a linha contra o Temporal, e ela fica
 * 'em_execucao' para sempre — foi exatamente assim que 2 execuções reais de
 * `inteligencia-conta` ficaram presas desde 24/09/2026 (achado original desta unidade).
 *
 * Para toda run 'em_execucao' mais velha que `AI_RUN_EXPIRATION_WINDOW_MS`, consulta o
 * workflow real no Temporal:
 * - `RUNNING` de verdade → não é lixo, é só um agente lento. NÃO fecha (decorrer do tempo não
 *   é, por si só, motivo para fechar nada).
 * - Qualquer outro status, ou workflow não encontrado → fecha como `'falha'` (mesmo
 *   vocabulário de `finishAiRunOnWorkflowFailureActivity`, já reconhecido pela tela Auditoria
 *   de IA, `AdminAiRunsPage.tsx`), com o status real do Temporal no motivo. NUNCA `'concluido'`
 *   — decorrer do tempo não é evidência de sucesso.
 *
 * `withScheduler` (não `withTenant`): a varredura é cross-tenant por natureza, mesmo padrão de
 * `capturePipelineHealthSnapshots`. O fechamento em si, por linha, usa `finishAiRun` — que já
 * escreve dentro do tenant certo — e a cláusula `status = 'em_execucao'` dela mesma evita
 * fechar uma linha que tenha terminado de verdade entre a consulta e o fechamento.
 */
export async function expireStuckAiRunsActivity(
  deps: ExpireStuckAiRunsDeps = {},
): Promise<ExpireStuckAiRunsResult> {
  const describeWorkflow = deps.describeWorkflow ?? describeAiAgentRunWorkflow;
  const db = getDb();
  const cutoff = new Date(Date.now() - AI_RUN_EXPIRATION_WINDOW_MS);

  const stuck = await withScheduler(db, (trx) =>
    trx
      .selectFrom("ai_runs")
      .select(["id", "organization_id as organizationId"])
      .where("status", "=", "em_execucao")
      .where("started_at", "<", cutoff)
      .execute(),
  );

  let expired = 0;
  let skippedStillRunning = 0;
  for (const run of stuck) {
    const workflow = await describeWorkflow(run.id);
    if (workflow?.status === "RUNNING") {
      skippedStillRunning += 1;
      continue;
    }
    const motivo = workflow
      ? `workflow Temporal encerrado (status=${workflow.status}) — run ficou presa em 'em_execucao'`
      : "workflow Temporal não encontrado para esta run — ficou presa em 'em_execucao'";
    await finishAiRun(db, run.organizationId, run.id, { status: "falha", errorMessage: motivo });
    expired += 1;
  }

  return { checked: stuck.length, expired, skippedStillRunning };
}

/**
 * Controles reais ANTES de qualquer chamada de modelo (doc 06 §11.6, ADR 0005 §3.7): (1) IA
 * desativada pela organização (doc 00 §5 regra 9 — produto funciona sem IA) — `ai_enabled`;
 * (2) orçamento mensal (`ai_monthly_budget_usd`/`ai_current_month_usage_usd`, reset real por
 * `ai_current_month_key`); (3) nenhuma credencial resolvida (nem BYO nem chave de
 * plataforma). Só depois disso o loop real de tool-calling roda (`runAgentToolLoop`).
 */
export async function runAiAgentActivity(
  input: RunAiAgentActivityInput,
): Promise<RunAiAgentActivityResult> {
  const db = getDb();
  const organizationId = input.organizationId;

  // Guarda de idempotência real (doc 10 §6, achado registrado nesta fase): `proxyActivities`
  // (workflows.ts) tem retry real (até 2 tentativas) — sem esta checagem, um retry depois de
  // uma execução JÁ terminada (chamada de IA real já cobrada, aprovação já criada) refaria a
  // chamada e poderia duplicar a aprovação. Curto-circuita se `ai_runs.status` já não é mais
  // 'em_execucao'.
  const existingRun = await withTenant(db, { organizationId }, (trx) =>
    trx.selectFrom("ai_runs").select(["status"]).where("id", "=", input.runId).executeTakeFirst(),
  );
  if (existingRun && existingRun.status !== "em_execucao") {
    return { status: existingRun.status };
  }

  const org = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("organizations")
      .select(["ai_enabled as aiEnabled", "ai_monthly_budget_usd as monthlyBudgetUsd"])
      .where("id", "=", organizationId)
      .executeTakeFirstOrThrow(),
  );

  // Fase 2 (doc 14 §2 itens 5 e 11) — governança do agente ANTES de qualquer chamada paga.
  // `ai_agent_settings` guarda o liga/desliga por agente e o nível de autonomia; quando não há
  // linha, valem os defaults (habilitado, autonomia baseline do catálogo).
  const agentSettings = await withTenant(db, { organizationId }, (trx) =>
    trx
      .selectFrom("ai_agent_settings")
      .select(["enabled", "autonomy_level as autonomyLevel"])
      .where("agent_key", "=", input.agentKey)
      .executeTakeFirst(),
  );
  const agentEnabled = agentSettings?.enabled ?? true;
  const autonomyLevel =
    agentSettings?.autonomyLevel ?? BASELINE_AUTONOMY_BY_AGENT[input.agentKey] ?? null;

  // Item 11: o disparo AUTOMÁTICO (`ai-agent-trigger.ts`) não passava por
  // `AiAgentsService.run()` e por isso ignorava o toggle por agente — um agente desligado na
  // Administração continuava rodando e gastando a cada mensagem inbound. A checagem passa a
  // existir aqui, no único caminho por onde TODA execução passa (manual e automática).
  if (!agentEnabled) {
    await finishAiRun(db, organizationId, input.runId, {
      status: "bloqueado_configuracao",
      output: {
        reason: `o agente '${input.agentKey}' está desabilitado para esta organização (ai_agent_settings.enabled=false)`,
      },
    });
    return { status: "bloqueado_configuracao" };
  }

  // Item 5: autonomia 'sempre_humana' impede que o agente seja acionado por gatilho automático
  // — só execução pedida por uma pessoa roda (e, mesmo assim, sem poder propor ação: o loop
  // não oferece `propose_suggestion`). Custo zero: barrado antes de qualquer chamada.
  const isAutomaticTrigger = input.requestedByUserEmail === SYSTEM_TRIGGER_EMAIL;
  if (autonomyLevel === "sempre_humana" && isAutomaticTrigger) {
    await finishAiRun(db, organizationId, input.runId, {
      status: "bloqueado_autonomia",
      output: {
        reason: `autonomia 'sempre_humana': o agente '${input.agentKey}' só executa quando uma pessoa solicita`,
        autonomyLevel,
      },
    });
    return { status: "bloqueado_autonomia" };
  }

  if (!org.aiEnabled) {
    await finishAiRun(db, organizationId, input.runId, {
      status: "sem_provedor",
      output: { reason: "IA desativada pela organização (organizations.ai_enabled=false)" },
    });
    return { status: "sem_provedor" };
  }

  // Período do orçamento = ciclo de cobrança do CMSaaS (fallback: mês civil); a virada refaz o acumulador.
  const { usageUsd: currentUsage } = await withTenant(db, { organizationId }, (trx) =>
    currentBudgetUsage(trx, organizationId),
  );

  const budget = Number(org.monthlyBudgetUsd);
  if (currentUsage >= budget) {
    await finishAiRun(db, organizationId, input.runId, {
      status: "orcamento_excedido",
      output: { reason: `orçamento de IA do ciclo (US$ ${budget.toFixed(2)}) já atingido` },
    });
    return { status: "orcamento_excedido" };
  }

  // Fase 4 do doc 14 (D11/D17) — `ai_credentials` foi REMOVIDA (migration 0072): não há mais
  // credencial própria por provedor guardada no CMCRM. Toda chamada passa pelo ai-proxy do
  // CMSaaS, que resolve a chave real (pool compartilhado ou, se a instalação cadastrou a
  // própria em `InstallationAiProviderCredential`, essa) — o CMCRM não precisa mais saber para
  // qual provedor "tem credencial", porque a resposta passou a ser sempre "todos, via o mesmo
  // gateway".
  //
  // ETAPA 3D (doc 20) — o fallback entre "provedores" (`AI_PROVIDERS`) foi removido. Medição
  // antes da remoção: desde a ETAPA 3C, `callModel` manda só `{taskType, messages, tools}` ao
  // ai-proxy — o `provider` que `runAgentToolLoop` recebia nunca chegava à chamada real, só
  // rotulava `ai_runs.provider`/`model` via `resolveModelSpec`. As duas "tentativas" (openai,
  // depois anthropic) faziam a MESMA chamada ao CMSaaS: vivo em execução, morto em efeito — não
  // havia resiliência para preservar, só risco de cobrança duplicada (um erro definitivo a meio
  // do loop, com passos já faturados em `costTotal`, reenviava a conversa inteira do zero na
  // "próxima tentativa", faturando de novo o que a primeira já tinha pago).

  const gateway = await opcoesDoGateway(
    "assincrono",
    chaveDaTentativa(input.idempotencyKey),
    input.organizationId,
  );
  const actor = await resolveActor(db, organizationId, input.requestedByUserEmail);
  const actorId = actor.id;
  // D12 (23/08/2026) — atribuição com nome legível, enviada ao CMSaaS em toda chamada. Antes
  // desta fase, `actor_ref`/`agent_key`/`trigger_type` eram sempre nulos nas 118 chamadas
  // registradas em produção; o painel de consumo não tinha como dizer QUEM gastou.
  //
  // `actorRef` é o NOME (`actor.nome`), quando existe — se o usuário não tiver nome cadastrado,
  // cai para o e-mail, que ainda identifica melhor que nada; nunca fica vazio quando há um
  // requisitante humano. Gatilho automático (`SYSTEM_TRIGGER_EMAIL`) não tem usuário: `actorRef`
  // fica ausente e `triggerType` diz "automation" — é o próprio agente que gasta, não uma pessoa.
  const atribuicao: Atribuicao = {
    actorRef: isAutomaticTrigger ? null : (actor.nome ?? input.requestedByUserEmail),
    agentKey: input.agentKey,
    triggerType: isAutomaticTrigger ? "automation" : "user",
  };

  const runtimeInput: RunAiAgentInput = {
    runId: input.runId,
    organizationId,
    agentKey: input.agentKey,
    targetType: input.targetType,
    targetId: input.targetId,
    mode: input.mode,
    requestedByUserEmail: input.requestedByUserEmail,
    prompt: input.prompt,
    conversationId: input.conversationId ?? null,
    history: input.history ?? null,
  };
  const loopOptions = { autonomyLevel };

  /**
   * Fase 2 (doc 14 §2 item 1) — `dry_run` roda seco, sem tocar em provedor nenhum (custo zero
   * comprovável). Em modo real, UMA ÚNICA chamada: um erro TRANSITÓRIO que sobreviveu às 3
   * tentativas com backoff do próprio loop (429/5xx) sobe como exceção para o Temporal
   * retentar a Activity inteira mais tarde — comportamento que o retry do workflow sempre
   * esperou e nunca recebia antes da Fase 2 (a Activity gravava 'falha' e retornava
   * normalmente, então o retry jamais disparava). Um erro DEFINITIVO (400/401/403/404) não tem
   * mais para onde cair: ETAPA 3D removeu o fallback entre "provedores", que já não existia de
   * fato (ver acima) — vira 'falha' direto, sem repetir a chamada. Os tokens já pagos não somem:
   * `partialOutcome` carrega o usage acumulado e ele é somado ao acumulado mensal antes de
   * propagar o erro.
   *
   * `"openai"` abaixo é um literal inerte: `resolveModelSpec`, dentro de `runAgentToolLoop`/
   * `runAgentDryRun`, não influencia a chamada real (ver comentário acima) — e o rótulo que ele
   * produzia em `ai_runs.provider`/`model` é sobrescrito para `null` em `commonPatch`, mesma
   * decisão já tomada hoje para `sistema:ocr-cnpj` (quem escolhe o par é o CMSaaS, não o CMCRM).
   */
  let outcome: RunAiAgentOutcome;
  if (input.mode === "dry_run") {
    outcome = await runAgentDryRun("openai", runtimeInput, actorId, db, loopOptions);
  } else {
    try {
      outcome = await runAgentToolLoop(
        "openai",
        gateway,
        atribuicao,
        runtimeInput,
        actorId,
        db,
        loopOptions,
      );
    } catch (err) {
      const partial = (err as { partialOutcome?: RunAiAgentOutcome }).partialOutcome;
      const status = err instanceof ModelCallError ? err.status : null;
      const transient = err instanceof ModelCallError ? err.retryable : true;
      if (transient) {
        // Deixa o Temporal retentar (`workflows.ts` já configura o retry da Activity).
        await finishAiRun(db, organizationId, input.runId, {
          status: "em_execucao",
          ...(partial?.output.parcial ? { output: partial.output } : {}),
          errorMessage: `falha transitória (HTTP ${status ?? "?"}) — aguardando retry do Temporal: ${err instanceof Error ? err.message.slice(0, 500) : String(err)}`,
        });
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      await finishAiRun(db, organizationId, input.runId, {
        status: "falha",
        output: { reason: "a execução de IA falhou (via CMSaaS)" },
        errorMessage: message.slice(0, 1000),
      });
      return { status: "falha" };
    }
  }

  const commonPatch = {
    evidence: outcome.evidence,
    confidence: outcome.confidence,
    tokensInput: outcome.tokensInput,
    tokensOutput: outcome.tokensOutput,
    // Fase 2 — cache real gravado na execução.
    tokensCachedInput: outcome.tokensCachedInput,
    tokensCacheWrite: outcome.tokensCacheWrite,
    // ETAPA 3D (doc 20) — outcome.provider/.model eram só o RÓTULO que o fallback entre
    // "provedores" alimentava (removido acima); quem decide o par real é o CMSaaS, por
    // task_type, sem receber provider/model nesta chamada. Gravar aqui o literal inerte
    // seria o mesmo erro que a Fase 5 (P5-2A, decisão do dono 19/10/2026) já corrigiu para
    // sistema:ocr-cnpj: null é o valor honesto; os consumidores (ai-runs.service.ts,
    // ai-billing-card.service.ts) já são null-safe desde a migration 0039.
    provider: null,
    model: null,
    pricingSource: outcome.pricingSource,
    costUsd: outcome.costUsd,
  };
  // O trace de retentativas entra no output da execução — é a evidência visível de que o
  // retry disparou (critério de aceite do doc 14 §2: "o trace mostra o retry").
  const outputWithTrace = outcome.retryTrace?.length
    ? { ...outcome.output, retryTrace: outcome.retryTrace }
    : outcome.output;

  // Recusa da reserva no meio do laço: nada mais saiu, e a execução fecha com o motivo.
  if (outcome.status === "orcamento_excedido" || outcome.status === "sem_provedor") {
    await finishAiRun(db, organizationId, input.runId, {
      status: outcome.status,
      output: outputWithTrace,
      tokensInput: outcome.tokensInput,
      tokensOutput: outcome.tokensOutput,
      costUsd: outcome.costUsd,
      errorMessage: String(outputWithTrace.summary ?? ""),
    });
    return { status: outcome.status };
  }

  if (outcome.status === "falha") {
    await finishAiRun(db, organizationId, input.runId, {
      status: "falha",
      output: outputWithTrace,
      errorMessage: outcome.errorMessage,
      ...commonPatch,
    });
    return { status: "falha" };
  }

  // Fase 2 (doc 14 §2 item 7): truncamento tem status próprio e NÃO é sucesso.
  if (outcome.status === "truncado") {
    // A tentativa que bateu no limite pode ter produzido menos que a anterior: fica o maior.
    const anterior = await withTenant(db, { organizationId }, (trx) =>
      trx.selectFrom("ai_runs").select("output").where("id", "=", input.runId).executeTakeFirst(),
    );
    const guardado = (anterior?.output as { parcial?: string } | null | undefined)?.parcial ?? "";
    const atual = typeof outputWithTrace.parcial === "string" ? outputWithTrace.parcial : "";
    const aviso = String(outputWithTrace.summary).split("\n\n")[0];
    await finishAiRun(db, organizationId, input.runId, {
      status: "truncado",
      output:
        guardado.length > atual.length
          ? { ...outputWithTrace, parcial: guardado, summary: `${aviso}\n\n${guardado}` }
          : outputWithTrace,
      errorMessage: outcome.errorMessage,
      ...commonPatch,
    });
    return { status: "truncado" };
  }

  if (outcome.status === "concluido" || input.mode === "dry_run" || input.mode === "teste_real") {
    // dry_run/teste_real nunca criam aprovação/efeito real (doc 10 §3: "trace/dry-run real"; teste_real é o teste real sem efeito, CMCRM-051) mesmo que o modelo tenha proposto uma ação.
    await finishAiRun(db, organizationId, input.runId, {
      status: "concluido",
      output: outputWithTrace,
      ...commonPatch,
    });

    // Fase 20 (copiloto flutuante) — a Activity é quem sabe o texto final real e o
    // `tool_trace` real desta execução; insere a mensagem real do assistente direto em
    // `copilot_messages` AQUI (nunca no polling do NestJS, que só enxerga `ai_runs.status`).
    // Só quando a execução REAL (nunca dry_run) do agente `copiloto` concluiu de verdade com
    // uma conversa real associada — `CopilotService` nunca dispara `copiloto` em dry_run.
    if (
      input.agentKey === "copiloto" &&
      input.mode === "real" &&
      outcome.status === "concluido" &&
      input.conversationId
    ) {
      const rawSummary =
        typeof (outcome.output as { summary?: unknown }).summary === "string"
          ? (outcome.output as { summary: string }).summary
          : "";
      // Achado real de validação e2e (Fase 20): quando o modelo conclui sem chamar nenhuma
      // tool estruturada (`toolCalls.length === 0` em `agent-runtime.ts`), `summary` é
      // `result.message.content` cru — e, em parte real das respostas capturadas, o próprio
      // modelo escreveu o encerramento textual "no_action" / "no_action{"summary":"..."}"
      // colado ao final da resposta natural (o modelo tratando o nome da tool terminal como
      // texto solto, não uma function-call estruturada). Confirmado pela revisão de segurança
      // independente: não é vazamento de prompt/tool_trace interno, é ruído de formatação do
      // modelo — mas aparecia real na bolha do chat via Playwright, visível ao usuário final.
      // Removido só na exibição do `copiloto` (não toca `agent-runtime.ts`/`activities.ts`
      // para os outros 8 agentes, que nunca exibem `summary` bruto numa bolha de chat).
      // Formato do eco varia por rodada (JSON solto, `no_action: summary: "..."`, ou só a
      // palavra `no_action`) — confirmado real rodando a suíte 2x; por isso o corte é a
      // partir da PRIMEIRA ocorrência da palavra `no_action` até o fim, não um formato fixo.
      // Achado real adicional (mesma suíte, rodada seguinte): o modelo às vezes devolve a
      // rota do link markdown com a barra escapada estilo JSON (`\/app/opportunities/x` em
      // vez de `/app/opportunities/x`), o que faz o parser de link do `CopilotWidget.tsx`
      // não reconhecer a rota (precisa começar literalmente por "/") e o link cair para
      // texto plano não clicável — desescapa `\/` → `/` antes de persistir, mesma disciplina
      // de tolerar variação de formatação do modelo sem depender só do `systemPrompt`.
      const summary = rawSummary
        .replace(/\\\//g, "/")
        .replace(/\s*no_action\b[\s\S]*$/i, "")
        .trimEnd();
      await withTenant(db, { organizationId }, (trx) =>
        trx
          .insertInto("copilot_messages")
          .values({
            conversation_id: input.conversationId as string,
            organization_id: organizationId,
            role: "assistant",
            content: summary,
            tool_trace: JSON.stringify(outcome.toolTrace ?? []),
          })
          .execute(),
      );
    }

    return { status: "concluido" };
  }

  // outcome.status === "proposto" && mode === "real" — cria a fila real (categoria 'ia', doc 10 §3).
  const actionArgs = (outcome.output as { actionArgs?: Record<string, unknown> }).actionArgs;
  const summary = String((outcome.output as { summary?: unknown }).summary ?? "Sugestão de IA");
  const actionType = (outcome.output as { actionType?: string }).actionType;
  const actionTitle = actionArgs?.title ? String(actionArgs.title) : "";
  const itemLabel = `${summary}${actionTitle ? ` — ${actionTitle}` : ""}`.slice(0, 500);
  // doc 12 §3 Fase 17 — achado real (não hipotético, encontrado rodando o e2e da fase): um
  // agente sem oportunidade como alvo direto da execução (ex. Gestor Comercial, org-wide) pode
  // propor uma ação real sobre uma oportunidade ESPECÍFICA via `actionArgs.opportunityId`
  // (`mark_opportunity_at_risk`). Sem isto, `related_opportunity_id` ficava sempre null para
  // esse caso — a aprovação era criada de verdade, mas ficava INVISÍVEL em `ApprovalsService.
  // list()`/`findById()` (recorte de visibilidade herda de `relatedOpportunityId`, doc 12 §3
  // Fase 17, `approvals.service.ts`) e um `PATCH` de decisão devolvia 404 real.
  const relatedOpportunityId =
    input.targetType === "opportunity"
      ? input.targetId
      : typeof actionArgs?.opportunityId === "string"
        ? actionArgs.opportunityId
        : null;

  // CMCRM-052 (QA E2E 08/11/2026): `baselineAutonomy: 'automatico_informativo'` (doc 01 §11.2)
  // diz que o agente só informa, nunca propõe ação que peça decisão humana — mas nada aqui
  // verificava isso: toda execução com `outcome.status === 'proposto'` virava aprovação
  // pendente real, mesmo vinda de um agente classificado como informativo (ex. Gestor
  // Comercial, único `canProposeAction: true` com este baseline, `agent-catalog.ts`). Entrega
  // como informativo, igual a um `no_action`: fecha a execução, nunca enfileira aprovação —
  // e, para o achado real não se perder, notifica pelo mesmo canal de 'aprovacao_pendente'.
  if (autonomyLevel === "automatico_informativo") {
    await finishAiRun(db, organizationId, input.runId, {
      status: "concluido",
      output: outputWithTrace,
      ...commonPatch,
    });
    await withTenant(db, { organizationId }, (trx) =>
      notifyOrgAdmins(trx, organizationId, {
        kind: "observacao_ia",
        title: `Observação de IA (${input.agentKey}): ${summary.slice(0, 500)}`,
        route: "/app/admin/ai/runs",
        sourceTable: "ai_runs",
        sourceId: input.runId,
      }),
    );
    return { status: "concluido" };
  }

  // ─────────────────────────────────────────────────────────────────────────────────────────
  // Fase 1 do doc 20, entregável 1 — O GATILHO.
  //
  // Este é o ponto onde a proposta de um agente vira trabalho: até aqui, sempre uma aprovação
  // para um humano decidir. A partir desta fase, quando o DONO já promoveu este `actionType`
  // (D03, decidido na tela de Autonomia e gravado em `ai_agent_settings.auto_action_types`), a
  // ação é executada direto e o humano continua no controle DEPOIS, pelo desfazer.
  //
  // A pergunta é feita à API, e não respondida aqui, por uma razão que não é de conveniência:
  // os executores reais moram lá, e o produto tem UM executor por ação, nunca dois. Ver
  // `ai/autonomy-api-client.ts` para as três saídas consideradas e por que esta é a única que
  // preserva isso.
  //
  // Falha ao perguntar, ou resposta `aprovacao`, seguem exatamente pelo caminho de sempre —
  // a aprovação é criada logo abaixo, e um humano decide. Não há caminho em que a incerteza
  // vire execução.
  if (actionType) {
    const decision = await resolveAutomaticExecution({
      organizationId,
      actionType,
      agentKey: input.agentKey,
      actionArgs: actionArgs ?? {},
      targetType: input.targetType,
      targetId: input.targetId,
      aiRunId: input.runId,
      communicationId: input.communicationId ?? null,
    });
    if (decision?.mode === "automatico" && decision.result) {
      // A API executou o efeito real e CONFIRMOU a entrada de desfazer de cada um deles. Quem
      // finaliza a execução é este worker, e não a API, porque tokens/provedor/modelo/custo
      // reais só existem aqui (`commonPatch`) — partir isso em dois `ai_runs` deixaria metade
      // da verdade em cada um.
      await finishAiRun(db, organizationId, input.runId, {
        status: "executado",
        output: {
          ...outcome.output,
          ...decision.result.output,
          executionMode: "automatico",
          undoLogIds: decision.result.effects.map((effect) => effect.undoLogId),
        },
        ...commonPatch,
      });
      return { status: "executado" };
    }
  }
  // ─────────────────────────────────────────────────────────────────────────────────────────

  try {
    const approvalId = await withTenant(db, { organizationId }, async (trx) => {
      const insertedApproval = await trx
        .insertInto("approvals")
        .values({
          organization_id: organizationId,
          category: "ia",
          subject: summary.slice(0, 500),
          requested_by_user_id: null,
          related_opportunity_id: relatedOpportunityId,
          related_lead_id: input.targetType === "lead" ? input.targetId : null,
          // doc 12 §3 Fase 13 — SEMPRE o alvo real da própria execução (`input.targetType`),
          // nunca um id vindo de `actionArgs` controlado pelo LLM (diferente de
          // `relatedOpportunityId` acima, que precisa desse fallback porque Gestor Comercial
          // não tem oportunidade como alvo direto) — o agente Comunicação SEMPRE roda com uma
          // empresa real como alvo direto (`ai-agent-trigger.ts`), então não há caso real que
          // precise confiar num companyId vindo do modelo.
          related_company_id: input.targetType === "company" ? input.targetId : null,
          evidence: outcome.evidence,
          status: "pendente",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("approval_items")
        .values({
          organization_id: organizationId,
          approval_id: insertedApproval.id,
          proposal_item_id: null,
          label: itemLabel || "Sugestão de agente de IA",
          status: "pendente",
          // `communicationId` entra no payload para o executor da APROVAÇÃO saber em qual
          // conversa escrever (doc 20 Fase 1, entregável 4) — o caminho automático recebe o
          // mesmo id direto na chamada interna. Aprovações criadas antes desta fase não têm o
          // campo e o executor cai no comportamento antigo, de propósito.
          payload: JSON.stringify({
            agentKey: input.agentKey,
            aiRunId: input.runId,
            actionType,
            actionArgs,
            communicationId: input.communicationId ?? null,
          }),
        })
        .execute();

      if (input.targetType === "lead" && input.targetId) {
        await trx
          .updateTable("leads")
          .set({ ai_suggestion_pending: true })
          .where("id", "=", input.targetId)
          .execute();
      }

      // Fase 21 (doc 12 §3, Tema 8 Parte B) — mesma notificação real de "aprovações
      // pendentes" que `ApprovalsService.submitProposal` grava para a categoria 'comerciais'.
      await notifyOrgAdmins(trx, organizationId, {
        kind: "aprovacao_pendente",
        title: `Aprovação pendente: ${summary.slice(0, 500)}`,
        route: "/app/approvals",
        sourceTable: "approvals",
        sourceId: insertedApproval.id,
      });

      return insertedApproval.id;
    });

    await finishAiRun(db, organizationId, input.runId, {
      status: "aguardando_aprovacao",
      output: outcome.output,
      relatedApprovalId: approvalId,
      ...commonPatch,
    });

    return { status: "aguardando_aprovacao" };
  } catch (error) {
    // Achado da autorrevisão de segurança desta fase: `approvals_org_lead_pending_ia_unique_idx`
    // (migration 0012) barra uma 2ª sugestão 'ia' pendente para o MESMO lead (ex. 2 cliques
    // rápidos em "Analisar com IA") — 23505 real, convertido aqui em 400 real, nunca 500
    // genérico (mesmo padrão de `ProductsService.isUniqueCodeViolation`/`ApprovalsService.
    // isUniqueViolation`).
    const errorCode =
      typeof error === "object" && error !== null && "code" in error
        ? (error as { code?: string }).code
        : undefined;
    if (errorCode === "23505") {
      await finishAiRun(db, organizationId, input.runId, {
        status: "falha",
        output: outcome.output,
        errorMessage: "já existe uma sugestão de IA pendente para este lead",
        ...commonPatch,
      });
      return { status: "falha" };
    }
    // Achado MÉDIO da revisão de segurança da Fase 17 (doc 12 §3): desde esta fase,
    // `related_opportunity_id` pode vir de `actionArgs.opportunityId` — controlado pelo LLM
    // (agente Gestor Comercial, sem oportunidade como alvo direto) — não mais só de
    // `input.targetId` (sempre um id real do workflow). Uma alucinação plausível do modelo
    // (id que não existe) violava a FK (23503) e subia como exceção não tratada da Activity,
    // deixando o `ai_run` sem status final coerente. Mesmo padrão do 23505 acima — nunca 500
    // genérico nem estado pendente indefinido.
    if (errorCode === "23503") {
      await finishAiRun(db, organizationId, input.runId, {
        status: "falha",
        output: outcome.output,
        errorMessage:
          "actionArgs.opportunityId proposto pelo agente não corresponde a uma oportunidade real",
        ...commonPatch,
      });
      return { status: "falha" };
    }
    throw error;
  }
}

// =============================================================================================
// Fase 12 (doc 10 §3): Billing & Platform Operations — heartbeat real contra o CMSaaS
// (`saasmanager-01`, ADR 0011 §6). Via Temporal Schedule (`ensure-heartbeat-schedule.ts`),
// mesmo raciocínio já usado para `runSlaSweep` (Fase 3, doc 10 §2 item 6 — confirmação
// explícita exigida a cada fase que introduz execução periódica nova): heartbeat client-
// initiated 15-60min contra um serviço externo real é exatamente o tipo de execução
// recorrente que não pode depender da aba do navegador nem de um processo `apps/api` de pé o
// tempo todo — só o worker (processo separado) precisa estar de pé quando o Schedule disparar.
// =============================================================================================

export interface CmsaasHeartbeatResult {
  ok: boolean;
  httpStatus: number;
  licenseVerified: boolean;
  error?: string;
  /** F2 do doc 16: o que a licença desta rodada fez com a chave do par (D39). */
  parDoPresales?: { mudou: boolean; estado: string };
  /** Fase 2: o que este heartbeat trouxe de `commands`/`messages` e o que foi feito com isso. */
  inbox?: {
    commandsSignatureOk: boolean;
    messagesSignatureOk: boolean;
    comandosRecebidos: number;
    comandosRegistrados: number;
    comandosConfirmados: number;
    mensagensRecebidas: number;
    mensagensNovas: number;
    mensagensNaoVerificadas: number;
    /** Fase 3: comandos que dispararam executor nesta rodada (`force_*`). */
    forcamentos: { idLocal: string; tipo: string }[];
  };
  /** De onde veio a API key usada nesta execução — `banco` depois que a tela grava uma. */
  apiKeySource?: string;
  /** Fase 3: o que este heartbeat LEVOU. Alimenta a Subscrição e o registro de execução. */
  coleta?: {
    logsEnviados: number;
    logsGraves: number;
    logsErro?: string;
    logsAviso?: string;
    findingsEnviados: number;
    scanErro?: string;
    scanDoCache: boolean;
    /** Um segundo envio aconteceu porque um comando do CMSaaS pediu coleta forçada. */
    reenviadoPorComando: boolean;
  };
  /** Fase 4, item 1 — o que o CMSaaS fez com o catálogo de tarefas de IA declarado neste heartbeat. */
  catalogoDeTarefasAdotado?: {
    acrescentadas: string[];
    removidas: string[];
    atualizadas: string[];
  } | null;
}

/** D18: reconstrói o estado do keyset a partir do banco, reverificando contra as raízes do build. */
async function carregarEstadoDoKeyset(db: Kysely<Database>): Promise<void> {
  const g = await lerKeysetGuardado(db);
  const estado = restaurarEstadoDoKeyset(
    g ? { keyset: g.keyset, signatureB64: g.signatureB64, version: g.version } : null,
  );
  if (estado.tipo === "invalido") {
    logger.warn(
      "keyset: o keyset guardado não verifica contra as raízes deste build — licença e envelopes recusados até um keyset válido",
    );
  }
  definirEstadoDoKeyset(estado);
}

/** D18: avalia (raiz, forma, relógio, sem downgrade), grava e só então passa a valer. Só o veredito vai a log. */
async function aplicarKeysetRecebido(
  db: Kysely<Database>,
  keyset: unknown,
  signatureB64: string | undefined,
): Promise<void> {
  const atual = estadoAtualDoKeyset();
  const d = avaliarKeyset({
    keyset,
    signatureB64,
    raizes: raizesDeKeyset(),
    atual: atual.tipo === "aplicado" ? { version: atual.keyset.version, hash: atual.hash } : null,
  });
  if (!d.aplicar) {
    if (d.motivo !== "ja_aplicado")
      logger.warn({ motivo: d.motivo }, "keyset: license_keyset recusado");
    return;
  }
  const gravou = await gravarKeysetGuardado(db, {
    keyset: d.keyset,
    signatureB64: d.signatureB64,
    version: d.keyset.version,
    substituirInvalido: atual.tipo === "invalido",
  });
  if (!gravou) {
    // Outro processo gravou versão igual ou maior primeiro: relê em vez de aplicar por cima.
    await carregarEstadoDoKeyset(db);
    return;
  }
  definirEstadoDoKeyset({ tipo: "aplicado", keyset: d.keyset, hash: d.hash });
  logger.info({ version: d.keyset.version }, "keyset: license_keyset aplicado");
}

type RecusaDaResposta = "sem_licenca" | "assinatura" | "formato" | RecusaDaLicenca;

const ERRO_DA_RECUSA: Record<RecusaDaResposta, string> = {
  sem_licenca:
    "O CMSaaS respondeu sem licença. Nada foi aplicado; vale a última licença conferida.",
  assinatura:
    "Não deu para confirmar que a resposta veio do CMSaaS. Nada dela foi aplicado; vale a última licença conferida. Avise o suporte da CloudMountain.",
  formato:
    "A resposta do CMSaaS não traz uma licença no formato esperado. Nada dela foi aplicado; vale a última licença conferida.",
  atrasada: "Outra verificação, mais nova, já foi aplicada enquanto esta estava no ar.",
  chave_trocada:
    "A chave da API foi gravada depois deste pedido. A resposta da chave anterior foi ignorada.",
  data_no_futuro:
    "A licença recebida tem data mais de um dia à frente do relógio deste servidor. Nada foi aplicado: confira o relógio daqui e o do CMSaaS.",
  data_gravada_no_futuro:
    "A última licença aceita tem data no futuro e por isso a atual foi recusada. Grave a chave da API de novo em Subscrição e Licença.",
  repetida:
    "O CMSaaS devolveu uma resposta repetida ou mais antiga que a última aceita. Nada dela foi aplicado.",
  outra_instalacao:
    "A resposta do CMSaaS traz a licença de outra instalação. Nada dela foi aplicado. Se a chave da API foi trocada de propósito, grave a chave de novo em Subscrição e Licença.",
};

/** Confere a assinatura e grava a licença; vale para a resposta do sinal e para a do reenvio. */
async function aceitarLicencaDaResposta(
  db: Kysely<Database>,
  data: HeartbeatResponse,
  pedidoEnviadoEm: Date,
  chaveLidaEm: Date,
): Promise<
  { license: LicenseStatusPayload; recusa: null } | { license: undefined; recusa: RecusaDaResposta }
> {
  if (!data.license || !data.signature) return { license: undefined, recusa: "sem_licenca" };
  if (!verificarLicencaComLog(data.license, data.signature, logger)) {
    return { license: undefined, recusa: "assinatura" };
  }
  if (!formatoDeLicenca(data.license)) {
    logger.warn({ recusa: "formato" }, "heartbeat: licença recusada");
    return { license: undefined, recusa: "formato" };
  }
  const recusa = await gravarLicencaAceita(db, data.license, pedidoEnviadoEm, chaveLidaEm);
  if (recusa) {
    logger.warn({ recusa, emitida: data.license.issued_at }, "heartbeat: licença recusada");
    return { license: undefined, recusa };
  }
  return { license: data.license, recusa: null };
}

/** M3: só devolve o faturamento com licença aceita E assinatura própria que confere. */
function faturamentoAssinado(data: HeartbeatResponse, license: LicenseStatusPayload | undefined) {
  if (!license || !data.ia_kb_billing) return undefined;
  const ok = verifyIaKbBillingSignature(
    data.ia_kb_billing,
    license,
    data.ia_kb_billing_signature,
    data.ia_kb_billing_signing_kid,
  );
  return ok ? data.ia_kb_billing : undefined;
}

/**
 * Sem GUC de tenant/scheduler (`withTenant`/`withScheduler`) — `platform_installation_status`
 * (migration 0014) não tem `organization_id` nem RLS, dado da instalação inteira, não de um
 * tenant (ver comentário da migration). Só 1 linha (`id = 'singleton'`), select-then-write
 * explícito (nunca `ON CONFLICT`/upsert bruto, mesma disciplina do resto do projeto).
 *
 * Falha de rede/TLS (ex. CA interna ausente) propaga (`throw`) para o retry real do
 * `proxyActivities` (workflows.ts) — falha de negócio esperada (401 sem API key configurada,
 * 403 add-on desabilitado) NÃO propaga: é resultado de steady-state real, registrado no cache
 * para a tela de Administração mostrar o status real (nunca uma exceção não tratada vazando
 * como erro genérico do worker, mesma disciplina de "toda chamada a provedor externo precisa
 * de try/catch explícito" aplicada aqui na Activity em vez de num controller HTTP).
 */
export async function runCmsaasHeartbeat(): Promise<CmsaasHeartbeatResult> {
  const db = getDb();
  const baseUrl = process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01";

  // Fase 2, item 6 (D8): a chave vem do BANCO, cifrada, e é relida A CADA EXECUÇÃO — não no boot
  // do worker. É o ponto inteiro da decisão: com cache de processo, trocar a chave pela tela
  // funcionaria na API (processo por requisição) e não aqui (processo longo), deixando metade da
  // instalação autenticando com a chave antiga até alguém reiniciar o worker. Uma leitura de uma
  // linha a cada 1800s não é custo que justifique esse risco. `.env` segue como fallback de
  // bootstrap — ver `resolveCmsaasApiKey`.
  // Marcado ANTES da leitura: chave gravada daqui em diante não é a que este pedido usa.
  const chaveLidaEm = new Date();
  const credencial = await resolveCmsaasApiKey(db);
  const apiKey = credencial.apiKey;

  if (!apiKey) {
    const semChave =
      "API key do CMSaaS não configurada (nem no banco, nem em CMSAAS_INSTALLATION_API_KEY)";
    await upsertPlatformInstallationStatus(db, {
      last_heartbeat_ok: false,
      last_heartbeat_error: semChave,
    });
    return {
      ok: false,
      httpStatus: 0,
      licenseVerified: false,
      error: semChave,
      apiKeySource: credencial.source,
    };
  }

  // Fase 3 (ADR 0013 §2.1): o corpo do heartbeat deixa de ser três campos e passa a levar logs,
  // vulnerabilidades, saúde da máquina e configuração. A montagem vive em `heartbeat-payload.ts`
  // — nenhuma das coletas pode derrubar o heartbeat, e cada uma devolve o próprio motivo quando
  // falha (ver o cabeçalho daquele arquivo).
  const payload = await montarPayloadDoHeartbeat(db);

  // D18: o keyset aplicado é relido do banco A CADA execução (mesma razão da API key: processo
  // longo, estado que outro processo pode ter mudado) e REVERIFICADO contra as raízes do build. A
  // versão aplicada vai no pedido; o CMSaaS reenvia o keyset quando a dele é maior.
  await carregarEstadoDoKeyset(db);
  payload.body.applied_keyset_version = versaoDoKeysetAplicado();

  const enviadoEm = new Date();
  let result: Awaited<ReturnType<typeof submitHeartbeat>>;
  try {
    result = await submitHeartbeat({ baseUrl, apiKey }, payload.body);
  } catch (erro) {
    // Falha de rede/TLS sai como exceção (o Temporal tenta de novo), mas a tela não pode
    // continuar dizendo "sucesso": grava a falha e a hora ANTES de propagar.
    await upsertPlatformInstallationStatus(db, {
      last_heartbeat_ok: false,
      last_heartbeat_error: redactText(falhaDeRedeEmPortugues(erro)),
    });
    await contarFalhasSeguidas(db, false);
    throw erro;
  }

  const httpOk = result.status === 200 && result.data.success === true;
  // D18: o keyset desta resposta é aplicado ANTES de verificar qualquer coisa assinada nela — a
  // licença e os comandos do MESMO heartbeat já podem ser da chave nova.
  // Nunca derruba o heartbeat: sem ele a instalação perde a licença.
  if (httpOk && result.data.license_keyset) {
    try {
      await aplicarKeysetRecebido(
        db,
        result.data.license_keyset,
        result.data.license_keyset_signature,
      );
    } catch (erro) {
      logger.warn(
        { erro: erro instanceof Error ? erro.message : String(erro) },
        "keyset: falha ao aplicar o license_keyset",
      );
    }
  }
  const conferida = httpOk
    ? await aceitarLicencaDaResposta(db, result.data, enviadoEm, chaveLidaEm)
    : { license: undefined, recusa: null };
  const license = conferida.license;
  // Resposta ultrapassada por outra rodada (sinal manual junto do agendado) não é falha: os
  // comandos dela valem (o CMSaaS não os reenvia); licença, faturamento e versão, não.
  const atrasada = conferida.recusa === "atrasada";
  const semFalha = atrasada || conferida.recusa === "chave_trocada";

  // F2 do doc 16 (D39): a chave do par chega DENTRO deste envelope, e é guardada só quando a
  // assinatura Ed25519 verificou — `license` acima já é `undefined` quando não verificou. Uma
  // chave de origem não verificada seria pior do que chave nenhuma: ela apontaria a escrita do
  // CRM para quem tivesse conseguido responder no lugar do CMSaaS. A AUSÊNCIA do campo também é
  // aplicada, e é assim que a revogação do par chega aqui: sem comando, sem passo manual.
  let parDoPresales: { mudou: boolean; estado: string } | undefined;
  if (license) {
    try {
      parDoPresales = await aplicarChaveDaLicenca(
        db,
        license as { pair_key?: string; environment?: string },
      );
    } catch (erro) {
      // Guardar a chave do par não pode derrubar o heartbeat: sem ele a instalação perde licença,
      // bloqueio e módulos — muito mais do que uma integração parada.
      logger.warn(
        { erro: erro instanceof Error ? erro.message : String(erro) },
        "cdc16-f2: falha ao guardar a chave do par",
      );
    }
    // CMPEX F7 (A4): a chave do par CMPEX vem no campo `pair_key_cmpex` da MESMA licença assinada (só
    // com par CMPEX ativo); a ausência apaga a chave guardada. Falha aqui nunca derruba o heartbeat.
    try {
      await aplicarChaveCmpexDaLicenca(db, license as { pair_key_cmpex?: unknown });
    } catch (erro) {
      logger.warn(
        { erro: erro instanceof Error ? erro.message : String(erro) },
        "cmpex-f7: falha ao guardar a chave do par CMPEX",
      );
    }
  }

  // U-INT-17 (QA F2, 08/11/2026, INT-006): reverifica o par a CADA heartbeat, nao so quando
  // uma chave nova chega -- sem isso, o retrato (queue_enabled, verified_at) fica congelado
  // desde o ultimo repareamento, mesmo com a licenca saudavel e o par ativo.
  // verificarParDoPresales ja sai sem fazer nada quando nao ha chave guardada, e nunca lanca
  // (try/catch interno).
  await verificarParDoPresales(db);
  await reenviarEnviosPresos(db, (fila, erro) =>
    logger.warn({ fila, erro }, "lote17: reenvio ao CMPCP falhou"),
  );
  // R10: o que ficou pendente numa queda é reenviado. Falha aqui não derruba o heartbeat.
  try {
    await reenviarMensagensPendentes(db);
  } catch (erro) {
    logger.warn(
      { erro: erro instanceof Error ? erro.name : "erro" },
      "r10: reenvio das mensagens pendentes falhou",
    );
  }
  try {
    await reenviarAvisosPendentes(db);
  } catch (erro) {
    logger.warn(
      { erro: erro instanceof Error ? erro.name : "erro" },
      "r10: reenvio dos avisos de esquecimento falhou",
    );
  }
  // 0174: conferência periódica — a lista de verticais vai inteira a cada heartbeat (contrato §4).
  await conferirCatalogosDeVerticais(db);

  // LOTE9/LOTE11: a licença já foi gravada por `gravarLicencaAceita`; sem licença aceita a rodada é
  // falha e o resto da linha fica como estava. O texto de erro da resposta não é assinado: grava-se
  // só o código HTTP.
  let erroDoSinal: string | null = null;
  if (!httpOk) erroDoSinal = erroDaRespostaDoCmsaas(result.status);
  else if (conferida.recusa && !atrasada) erroDoSinal = ERRO_DA_RECUSA[conferida.recusa];
  const faturamento = faturamentoAssinado(result.data, license);
  // Descartado sem assinatura: fica registrado, e o cartão de IA avisa.
  const semAssinatura = Boolean(license) && Boolean(result.data.ia_kb_billing) && !faturamento;
  if (semAssinatura) {
    logger.warn("heartbeat: faturamento de IA sem assinatura que confira foi descartado");
  }
  // Marca o descarte; um faturamento assinado limpa a marca; sem nenhum dos dois, fica como está.
  let recusadoEm: string | null | undefined = faturamento ? null : undefined;
  if (semAssinatura) recusadoEm = new Date().toISOString();
  await upsertPlatformInstallationStatus(db, {
    ia_kb_billing: faturamento ? JSON.stringify(faturamento) : undefined,
    ia_kb_billing_refused_at: recusadoEm,
    last_heartbeat_ok: semFalha ? undefined : Boolean(license),
    last_heartbeat_error: semFalha ? undefined : erroDoSinal,
  });

  if (!semFalha) await contarFalhasSeguidas(db, Boolean(license));

  if (faturamento) await reconciliarOrcamentoComHeartbeat(db, faturamento, enviadoEm);

  // Fase 2, itens 1-3: comandos e mensagens. Só quando a resposta é boa — uma resposta de erro não
  // carrega envelope assinado nenhum, e tentar processá-la só produziria ruído de "assinatura
  // inválida" que esconderia a causa real (o HTTP que falhou).
  //
  // Fora do `upsert` de status acima de propósito: se o registro da entrada falhar, o snapshot da
  // licença já está gravado e a tela continua contando a verdade sobre a licença. O inverso — o
  // processamento derrubar a Activity antes de gravar o status — deixaria a tela mentindo por até
  // 30 minutos sobre o último heartbeat.
  // Fase 3: o cursor de log só avança quando o CMSaaS ACEITOU o envio. Um heartbeat que falhou não
  // cobriu janela nenhuma — avançar aqui apagaria aqueles logs para sempre, sem erro em lugar
  // nenhum, que é a mesma classe de defeito da entrega única de mensagem que a Fase 2 tratou.
  if (license || atrasada) await confirmarJanelaDeLogs(db, payload.janelaAte);

  // Fase 5 (ADR 0013 §2.8): `latest_release` chega em toda resposta, dentro do envelope assinado
  // v2, e até aqui era VERIFICADO e descartado. A tela de Atualizações roda no processo da API,
  // que não fala com o CMSaaS — guardar o que ele oferece (e quando isso foi conferido) é o que
  // faz os dois processos concordarem sobre qual é a versão nova.
  //
  // Fora do `if` do inbox de propósito: mesmo uma resposta sem comando nenhum traz `latest_release`
  // e traz a hora em que ela foi conferida, que é a informação que a tela usa para não apresentar
  // um dado de até 30 minutos atrás como se fosse de agora.
  // LOTE9: a versão oferecida só é gravada (e as notas só são buscadas) se a assinatura de
  // `{commands, latest_release}` conferir. Sem isso fica a última oferta conferida.
  const versaoConferida = Boolean(license) && verifyCommandsSignature(result.data);
  if (httpOk) {
    try {
      // Sem versão oferecida não há notas a buscar, e a marca delas não pode ficar para trás.
      if (versaoConferida && !result.data.latest_release) {
        await anotarSemProva(db, { notas: null });
      }
      if (versaoConferida) {
        await registrarReleaseOferecida(db, result.data.latest_release, getAppVersion(), {
          buscarNotas: async (releaseId) => {
            const notas = await fetchReleaseNotes({ baseUrl, apiKey }, releaseId);
            if (notas.ok || notas.semAssinatura) {
              await anotarSemProva(db, { notas: notas.semAssinatura ?? null });
            }
            return notas;
          },
        });
      } else {
        const atual = getAppVersion();
        await gravarEstadoDeAtualizacao(db, {
          current_version: atual.version,
          current_git_sha: atual.gitSha,
          current_version_at: new Date().toISOString(),
        });
      }
      // O agendamento ("Planejar atualização") é disparado AQUI, e não por um Schedule próprio:
      // uma segunda fonte de "quando é hora de atualizar" divergiria da primeira no primeiro fuso
      // horário mal resolvido. A consequência é a latência de até 1800s, que a tela nomeia.
      const agendamento = await dispararAgendamentoVencido(db, getAppVersion());
      if (agendamento.disparou) {
        logger.info(
          { detalhe: agendamento.detalhe },
          "heartbeat: agendamento de atualização disparado",
        );
      }
    } catch (erro) {
      // Mesma disciplina da coleta (Fase 3): o Sistema de Atualização é informação, e a licença
      // não pode cair junto com ele. O erro vai para o log com a mensagem em texto — `{ err }`
      // saiu vazio no log real uma vez, e a causa teve de ser reproduzida à mão.
      logger.warn(
        { erro: erro instanceof Error ? erro.message : String(erro) },
        "heartbeat: não consegui gravar o estado do Sistema de Atualização",
      );
    }
  }

  // Fase 4, item 1 — o que o CMSaaS fez com as 14 chaves declaradas. Não silencioso: um
  // catálogo que muda sozinho do lado de lá, sem que ninguém veja, é o mesmo defeito que a
  // Fase 1 corrigiu para `ai_task_config_descartadas`.
  const catalogoAdotado = license ? (result.data.ai_task_catalog_adotado ?? null) : null;
  if (
    catalogoAdotado &&
    (catalogoAdotado.acrescentadas.length ||
      catalogoAdotado.removidas.length ||
      catalogoAdotado.atualizadas.length)
  ) {
    console.info(
      `[heartbeat] catálogo de tarefas de IA adotado pelo CMSaaS: ${JSON.stringify(catalogoAdotado)}`,
    );
  }

  let inbox: CmsaasHeartbeatResult["inbox"];
  let reenviadoPorComando = false;
  if (httpOk) {
    const entrada = {
      ackCommand: (commandId: string, body: { status: "completed" | "failed"; reason?: string }) =>
        ackCommand({ baseUrl, apiKey }, commandId, body).then((r) => ({
          status: r.status,
          ok: r.ok,
          message: r.message,
        })),
      // Fase 3: os dois comandos que a Fase 2 registrava sem executar passam a executar. Cada um
      // devolve o detalhe que vai para `outcome_detail` — quem executa é quem sabe descrever.
      executores: {
        forcarColetaDeLogs: async () => {
          // Recua o cursor 24h. Sem isso, "coletar agora" devolveria os poucos minutos desde o
          // último heartbeat: tecnicamente uma coleta, na prática nada.
          await recuarCursorDeLogs(db, new Date(Date.now() - 24 * 60 * 60 * 1000));
          return "Executado: a janela de coleta de log foi recuada para as últimas 24 horas e o heartbeat é reenviado com elas.";
        },
        forcarScanDeVulnerabilidade: async () => {
          await invalidarCacheDoScan(db);
          return "Executado: o cache do laudo foi invalidado, `pnpm audit` roda de novo e o heartbeat é reenviado com o laudo recém-produzido.";
        },
        // Fase 5 (D5/D7): registra a solicitação, calcula o plano por peça a partir do diff git
        // real e grava tudo no histórico — sem aplicar, porque não há onde aplicar. O detalhe
        // devolvido é o que a tela do CMSaaS vai ler em `outcome_detail`, e ele diz "NÃO
        // aplicado" com todas as letras.
        aplicarAtualizacao: (payload: unknown) => executarApplyUpdate(db, payload, getAppVersion()),
      },
    };
    inbox = await processarEntradaDoHeartbeat(db, result.data, {
      ...entrada,
      recusaDaResposta: atrasada ? undefined : (conferida.recusa ?? undefined),
    });

    // O comando chega DENTRO da resposta do heartbeat, ou seja, sempre depois de o corpo desta
    // rodada já ter partido. Reenviar é o que faz o comando ter efeito agora em vez de daqui a
    // até 30 minutos — a "latência nomeada" que o plano cobra da Fase 5, resolvida aqui para os
    // dois comandos que esta fase passou a executar.
    //
    // O reenvio roda uma vez só (sem recursão). A resposta dele passa pela MESMA conferência de
    // licença e os comandos dela têm os mesmos executores: confirmar sem executar os perderia.
    if (inbox.forcamentos.length > 0) {
      reenviadoPorComando = true;
      let desfecho: string;
      try {
        const forcado = await montarPayloadDoHeartbeat(db);
        const reenviadoEm = new Date();
        const segundo = await submitHeartbeat({ baseUrl, apiKey }, forcado.body);
        const segundoOk = segundo.status === 200 && segundo.data.success === true;
        if (segundoOk) {
          const conferidaNoReenvio = await aceitarLicencaDaResposta(
            db,
            segundo.data,
            reenviadoEm,
            chaveLidaEm,
          );
          const recusaNoReenvio =
            conferidaNoReenvio.recusa === "atrasada" ? null : conferidaNoReenvio.recusa;
          if (!recusaNoReenvio) await confirmarJanelaDeLogs(db, forcado.janelaAte);
          const doReenvio = await processarEntradaDoHeartbeat(db, segundo.data, {
            ...entrada,
            recusaDaResposta: recusaNoReenvio ?? undefined,
          });
          await registrarDesfechoDoForcamento(
            db,
            doReenvio.forcamentos,
            "O dado coletado vai no próximo sinal de vida.",
          );
          desfecho = `Reenvio concluído: ${forcado.logsEnviados} log(s) e ${forcado.findingsEnviados} achado(s) entregues ao CMSaaS.`;
        } else {
          desfecho = `Reenvio RECUSADO pelo CMSaaS (HTTP ${segundo.status}); o dado coletado vai no próximo heartbeat.`;
        }
      } catch (erro) {
        desfecho = `Reenvio FALHOU: ${erro instanceof Error ? erro.message : String(erro)}; o dado coletado vai no próximo heartbeat.`;
      }
      await registrarDesfechoDoForcamento(db, inbox.forcamentos, desfecho);
    }
  }

  return {
    ok: Boolean(license) || atrasada,
    httpStatus: result.status,
    licenseVerified: Boolean(license) || atrasada,
    parDoPresales,
    error: erroDoSinal ?? undefined,
    inbox,
    apiKeySource: credencial.source,
    coleta: {
      logsEnviados: payload.logsEnviados,
      logsGraves: payload.logsGraves,
      logsErro: payload.logsErro,
      logsAviso: payload.logsAviso,
      findingsEnviados: payload.findingsEnviados,
      scanErro: payload.scanErro,
      scanDoCache: payload.scanDoCache,
      reenviadoPorComando,
    },
  };
}

// =============================================================================================
// F11 (01/09/2026) - historico de hardware/servicos deste processo. Mesmo programa ja implantado
// no Presales e no CMSaaS (fleet-manager PR #79); aqui reaproveita coletarSystemInfo()/
// coletarStatusDosServicos() (infra/temporal/src/platform/), as MESMAS funcoes que ja montam o
// heartbeat para o CMSaaS - as duas leituras nunca divergem.
// =============================================================================================

export interface HardwareSampleResult {
  amostrado: boolean;
}

export async function runHardwareSample(): Promise<HardwareSampleResult> {
  const db = getDb();
  const info = coletarSystemInfo();
  const servicos: ServicoReportado[] = await coletarStatusDosServicos(db).catch(() => []);

  // Só na tela desta instalação; o heartbeat do CMSaaS segue com os três serviços de sempre.
  servicos.push(await checarCanalInterno());

  await db
    .insertInto("hardware_samples")
    .values({
      id: randomUUID(),
      cpu_load_percent: info.cpu_load_percent,
      memory_used_mb: info.memory_used_mb,
      total_memory_mb: info.total_memory_mb,
      disk_used_mb: info.disk_used_mb ?? null,
      disk_total_mb: info.disk_total_mb ?? null,
      services: JSON.stringify(servicos),
    })
    .execute();

  return { amostrado: true };
}

export interface HardwareRollupResult {
  buckets: number;
  amostrasApagadas: number;
  bucketsComErro: number;
}

const RETENCAO_BRUTA_HARDWARE_MS = 7 * 24 * 60 * 60 * 1000;

interface ServicoDeHardware {
  key: string;
  label: string;
  status: "operational" | "degraded" | "down" | "unknown";
  latency_ms?: number;
  detail?: string;
}

const GRAVIDADE_DO_SERVICO: Record<ServicoDeHardware["status"], number> = {
  down: 3,
  degraded: 2,
  unknown: 1,
  operational: 0,
};

function piorServicoDeHardwarePorChave(listas: ServicoDeHardware[][]): ServicoDeHardware[] {
  const porChave = new Map<string, ServicoDeHardware>();
  for (const lista of listas) {
    for (const s of lista) {
      const atual = porChave.get(s.key);
      if (!atual || GRAVIDADE_DO_SERVICO[s.status] > GRAVIDADE_DO_SERVICO[atual.status]) {
        porChave.set(s.key, s);
      }
    }
  }
  return [...porChave.values()];
}

function mediaDeHardware(valores: (number | null)[]): number | null {
  const validos = valores.filter((v): v is number => v !== null && Number.isFinite(v));
  if (validos.length === 0) return null;
  return Math.round((validos.reduce((a, b) => a + b, 0) / validos.length) * 100) / 100;
}

function chaveDaHoraDeHardware(d: Date): string {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getUTCHours()}`;
}
function inicioDaHoraDeHardware(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()));
}

/**
 * Uma vez por hora: agrega hardware_samples com mais de 7 dias em hardware_samples_hourly (media
 * dos numericos, pior status por servico) e apaga a bruta agregada. Cada bucket numa transacao
 * propria - uma queda no meio deixa a bruta intacta pro proximo disparo reprocessar do zero, nunca
 * duplica nem perde amostra.
 *
 * Sem a ressalva de "manter a leitura mais recente" que o rollup do CMSaaS tem: o CMCRM e uma
 * unica instalacao por deploy, nao uma frota - nao ha lista de instalacoes que dependa de achar
 * "a ultima leitura" desta serie especificamente.
 *
 * Cada bucket e isolado num try/catch proprio: uma hora que falhar (ex. erro de dado, falha
 * transitoria de conexao) fica intacta na bruta para o proximo disparo tentar de novo, mas NAO
 * pode travar as horas mais novas atras dela na mesma execucao - esse travamento em cadeia foi
 * o que represou 29k amostras entre 18/09 e 15/10/2026 (ver /tmp/analise-20261022-CMCRM.md).
 */
export async function runHardwareRollup(): Promise<HardwareRollupResult> {
  const db = getDb();
  const corte = new Date(Date.now() - RETENCAO_BRUTA_HARDWARE_MS);

  const antigas = await db
    .selectFrom("hardware_samples")
    .selectAll()
    .where("measured_at", "<", corte)
    .orderBy("measured_at", "asc")
    .execute();

  if (antigas.length === 0) return { buckets: 0, amostrasApagadas: 0, bucketsComErro: 0 };

  const porHora = new Map<string, typeof antigas>();
  for (const amostra of antigas) {
    const chave = chaveDaHoraDeHardware(amostra.measured_at);
    const lista = porHora.get(chave) ?? [];
    lista.push(amostra);
    porHora.set(chave, lista);
  }

  let amostrasApagadas = 0;
  let bucketsComErro = 0;
  let bucketsOk = 0;
  for (const [chave, amostrasDaHora] of porHora) {
    const inicio = inicioDaHoraDeHardware(amostrasDaHora[0]!.measured_at);
    const ids = amostrasDaHora.map((a) => a.id);

    try {
      await db.transaction().execute(async (tx) => {
        const jaExiste = await tx
          .selectFrom("hardware_samples_hourly")
          .select("id")
          .where("bucket_start", "=", inicio)
          .executeTakeFirst();

        if (!jaExiste) {
          const servicosDaHora = amostrasDaHora.map(
            (a) => a.services as unknown as ServicoDeHardware[],
          );
          await tx
            .insertInto("hardware_samples_hourly")
            .values({
              id: randomUUID(),
              bucket_start: inicio.toISOString(),
              cpu_load_percent: mediaDeHardware(amostrasDaHora.map((a) => a.cpu_load_percent)),
              memory_used_mb: mediaDeHardware(amostrasDaHora.map((a) => a.memory_used_mb)),
              total_memory_mb: mediaDeHardware(amostrasDaHora.map((a) => a.total_memory_mb)),
              disk_used_mb: mediaDeHardware(amostrasDaHora.map((a) => a.disk_used_mb)),
              disk_total_mb: mediaDeHardware(amostrasDaHora.map((a) => a.disk_total_mb)),
              services_summary: JSON.stringify(piorServicoDeHardwarePorChave(servicosDaHora)),
              sample_count: amostrasDaHora.length,
            })
            .execute();
        }

        await tx.deleteFrom("hardware_samples").where("id", "in", ids).execute();
      });

      amostrasApagadas += ids.length;
      bucketsOk += 1;
    } catch (erro) {
      bucketsComErro += 1;
      logger.error(
        {
          chave,
          inicio: inicio.toISOString(),
          erro: erro instanceof Error ? erro.message : String(erro),
        },
        "rollup de hardware falhou para um bucket, seguindo para o proximo sem travar a esteira",
      );
    }
  }

  return { buckets: bucketsOk, amostrasApagadas, bucketsComErro };
}

interface PlatformInstallationStatusPatch {
  ia_kb_billing?: string;
  ia_kb_billing_refused_at?: string | null;
  last_heartbeat_ok?: boolean;
  last_heartbeat_error?: string | null;
}

function erroDaRespostaDoCmsaas(status: number): string {
  const dica = status === 401 || status === 403 ? " Confira a chave da instalação." : "";
  return `O CMSaaS não aceitou o sinal de vida (HTTP ${status}).${dica}`;
}

/** Quantas verificações seguidas falham antes de o administrador ser avisado. */
export const FALHAS_PARA_AVISAR = 3;

function falhaDeRedeEmPortugues(erro: unknown): string {
  const causa = (erro as { cause?: { code?: unknown } } | null)?.cause?.code;
  const detalhe = typeof causa === "string" ? ` (código ${causa})` : "";
  return `Não foi possível falar com o CMSaaS: a conexão não respondeu${detalhe}.`;
}

/** As novas tentativas do Temporal são a MESMA verificação: só a primeira conta. */
function primeiraTentativa(): boolean {
  try {
    return activityContext.current().info.attempt === 1;
  } catch {
    return true; // chamada fora de uma Activity (teste)
  }
}

/**
 * Sucesso zera a contagem. Na falha número `FALHAS_PARA_AVISAR` os administradores de cada
 * organização recebem um aviso no sistema — um só por sequência de falhas.
 */
async function contarFalhasSeguidas(db: Kysely<Database>, ok: boolean): Promise<void> {
  if (ok) {
    await db
      .updateTable("platform_installation_status")
      .set({ heartbeat_failures: 0, heartbeat_failing_since: null })
      .where("id", "=", "singleton")
      .execute();
    return;
  }
  if (!primeiraTentativa()) return;
  const estado = await db
    .updateTable("platform_installation_status")
    .set({
      heartbeat_failures: sql<number>`coalesce(heartbeat_failures, 0) + 1`,
      heartbeat_failing_since: sql<string>`coalesce(heartbeat_failing_since, now())`,
    })
    .where("id", "=", "singleton")
    .returning(["heartbeat_failures", "heartbeat_failing_since"])
    .executeTakeFirst();
  if (Number(estado?.heartbeat_failures) !== FALHAS_PARA_AVISAR) return;

  const organizations = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select(["id", "timezone"]).execute(),
  );
  for (const org of organizations) {
    const desde = new Date(estado?.heartbeat_failing_since ?? Date.now()).toLocaleString("pt-BR", {
      timeZone: org.timezone,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    await withTenant(db, { organizationId: org.id }, (trx) =>
      notifyOrgAdmins(trx, org.id, {
        kind: "licenca",
        title: "A verificação da licença está falhando",
        body: `As últimas ${FALHAS_PARA_AVISAR} verificações não deram certo, a primeira em ${desde}. Abra Subscrição e Licença para ver o motivo.`,
        route: "/app/admin/subscription",
      }),
    );
  }
}

async function upsertPlatformInstallationStatus(
  db: Kysely<Database>,
  patch: PlatformInstallationStatusPatch,
): Promise<void> {
  const existing = await db
    .selectFrom("platform_installation_status")
    .select("id")
    .where("id", "=", "singleton")
    .executeTakeFirst();
  const row = {
    ...patch,
    last_heartbeat_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (existing) {
    await db
      .updateTable("platform_installation_status")
      .set(row)
      .where("id", "=", "singleton")
      .execute();
  } else {
    await db
      .insertInto("platform_installation_status")
      .values({ id: "singleton", ...row })
      .execute();
  }
}

export interface CmsaasAiProxyTestInput {
  /** Quem paga e de quem é o saldo: sem organização nada sai (R2-08). */
  organizationId?: string;
  taskType: string;
  prompt: string;
}

export interface CmsaasAiProxyTestResult {
  ok: boolean;
  httpStatus: number;
  text?: string;
  billedCostUsd?: number;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Fase 12 (doc 10 §3): chamada real de IA GOVERNADA pelo CMSaaS (ADR 0011 §6, `POST
 * /ai-proxy/generate-text`) — roda em Activity por exigência do ADR 0005 §4 item 6 ("chamada
 * a provider de IA só dentro de Activity"), mesma regra já aplicada em `runAiAgentActivity`
 * (Fase 10), mesmo se aqui o "provider" imediato seja o próprio CMSaaS, que por sua vez repassa
 * a um provider real. Disparada por `client.execute` (não `client.start`) a partir de
 * `BillingTemporalClientService` — ação administrativa síncrona sob demanda (botão "Testar
 * chamada de IA governada"), não um job de fundo: o admin espera o resultado na hora, mesma
 * garantia de durabilidade/retry do Temporal, só que aguardada em vez de consultada depois.
 */
export async function callCmsaasAiProxyTest(
  input: CmsaasAiProxyTestInput,
): Promise<CmsaasAiProxyTestResult> {
  const baseUrl = process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01";
  // Segundo dos três pontos que liam `process.env` (Fase 2, item 6): mesma fonte única do
  // heartbeat, mesma releitura por execução.
  const { apiKey } = await resolveCmsaasApiKey(getDb());

  if (!apiKey) {
    return {
      ok: false,
      httpStatus: 0,
      errorMessage:
        "API key do CMSaaS não configurada (nem no banco, nem em CMSAAS_INSTALLATION_API_KEY)",
    };
  }

  const result = await gerarTextoViaGateway(
    {
      baseUrl,
      apiKey,
      natureza: "sincrono",
      reservarSaldo: reservadorDeSaldoDeIa(getDb(), input.organizationId, operacaoDaActivity()),
    },
    { taskType: input.taskType, prompt: input.prompt },
    { triggerType: "user" },
  );

  if (!result.ok) {
    return {
      ok: false,
      httpStatus: result.httpStatus,
      errorCode: result.codigo,
      errorMessage: result.motivo,
    };
  }

  await recordSystemAiRun(getDb(), input.organizationId!, {
    task: "teste-ia",
    targetType: null,
    targetId: null,
    provider: "cmsaas",
    model: "cmsaas",
    tokensInput: result.dados.inputTokens,
    tokensOutput: result.dados.outputTokens,
    costUsd: result.custoCobradoUsd,
    summary: {},
  });
  return {
    ok: true,
    httpStatus: 200,
    text: result.dados.text,
    billedCostUsd: result.custoCobradoUsd,
  };
}

// =============================================================================================
// Fase 12 (doc 12): terceiro provider de e-mail (IMAP/SMTP manual) — polling real, mesmo
// desenho de `runSlaSweep` (alvo de Schedule, `withScheduler()` enumera todas as organizações,
// `withTenant()` por organização). Diferente de `runSlaSweep`: dentro de cada organização
// existem 0-N conexões reais (`integration_custom_email_connections`, `user_id` null =
// compartilhada da organização, preenchido = pessoal de um usuário — ambos os escopos são
// varridos pelo mesmo poll, um por um). Trabalho pesado de fato (conectar IMAP, parsear
// mensagem, escrever em `communications`) vive em `integrations/imap-sync.ts`
// (`syncCustomEmailConnection`) — esta activity só orquestra a enumeração multi-tenant.
// =============================================================================================

export interface ImapPollResult {
  connectionsScanned: number;
  messagesIngested: number;
  connectionsWithError: number;
}

/**
 * Fase 21 (doc 12 §3, Tema 8) — 2 passadas: a 1ª só enumera (todas as organizações, todas as
 * conexões) para conhecer o total real de passos ANTES de abrir o `job_runs` (Parte C, progresso
 * real nunca fabricado); a 2ª processa e incrementa. Notificação real (Parte B) só na
 * TRANSIÇÃO para erro (compara com `previousStatus` já armazenado — sem isso, uma conexão
 * quebrada notificaria a cada ciclo do poll) ou quando alguma mensagem real foi ingerida.
 */
export async function runImapPoll(): Promise<ImapPollResult> {
  // Sai antes de abrir o banco: nem a senha da caixa é lida, e `last_synced_at` fica como está.
  if (CORREIO_INTEGRADO_EM_REVISAO)
    return { connectionsScanned: 0, messagesIngested: 0, connectionsWithError: 0 };

  const db = getDb();
  const organizations = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select("id").execute(),
  );

  const pending: Array<{
    organizationId: string;
    connection: CustomEmailConnectionRow & { previousStatus: string };
  }> = [];
  for (const org of organizations) {
    const connections = await withTenant(db, { organizationId: org.id }, (trx) =>
      trx
        .selectFrom("integration_custom_email_connections")
        .select([
          "id",
          "organization_id",
          "user_id",
          "imap_host",
          "imap_port",
          "imap_use_tls",
          "username",
          "password_encrypted",
          "last_synced_at",
          "status as previousStatus",
        ])
        // A linha da organização é só o servidor de envio (sem IMAP).
        .where("imap_host", "is not", null)
        .$narrowType<{ imap_host: string; imap_port: number }>()
        .execute(),
    );
    for (const connection of connections) pending.push({ organizationId: org.id, connection });
  }

  const jobRunId = await startJobRun(db, "imap_poll", pending.length);

  let connectionsScanned = 0;
  let messagesIngested = 0;
  let connectionsWithError = 0;

  try {
    for (const { organizationId, connection } of pending) {
      connectionsScanned += 1;
      const result = await syncCustomEmailConnection(db, connection);
      messagesIngested += result.messagesIngested;
      if (result.status === "erro") connectionsWithError += 1;

      await withTenant(db, { organizationId }, async (trx) => {
        await trx
          .updateTable("integration_custom_email_connections")
          .set({
            status: result.status,
            error_message: redactData(result.errorMessage),
            last_synced_at: new Date().toISOString(),
          })
          .where("id", "=", connection.id)
          .execute();

        const becameError = result.status === "erro" && connection.previousStatus !== "erro";
        if (becameError || result.messagesIngested > 0) {
          const notification = becameError
            ? {
                kind: "integracao_sync",
                title: `E-mail (${connection.username}): falha na sincronização`,
                body: redactData(result.errorMessage ?? "falha ao sincronizar."),
              }
            : {
                kind: "integracao_sync",
                title: `E-mail (${connection.username}): sincronização concluída`,
                body: `${result.messagesIngested} mensagem(ns) nova(s) importada(s).`,
              };
          if (connection.user_id) {
            await notifyUser(trx, organizationId, connection.user_id, {
              ...notification,
              route: "/app/admin/integrations",
              sourceTable: "integration_custom_email_connections",
              sourceId: connection.id,
            });
          } else {
            await notifyOrgAdmins(trx, organizationId, {
              ...notification,
              route: "/app/admin/integrations",
              sourceTable: "integration_custom_email_connections",
              sourceId: connection.id,
            });
          }
        }
      });
      await advanceJobRun(db, jobRunId);
    }
  } catch (err) {
    await finishJobRun(
      db,
      jobRunId,
      "falhou",
      err instanceof Error ? err.message : "falha desconhecida no poll IMAP",
    );
    throw err;
  }

  await finishJobRun(db, jobRunId, "concluido");
  return { connectionsScanned, messagesIngested, connectionsWithError };
}

// =============================================================================================
// Fase 11.1 (doc 12): sincronização real de calendário (Google Calendar API + Microsoft Graph
// Calendar API), bidirecional — a LEITURA (poll) mora aqui, mesmo desenho de `runImapPoll`
// (`withScheduler()` enumera organizações, `withTenant()` por organização). Três fontes reais
// por organização (não uma): as conexões `google`/`microsoft` já existentes de
// `integration_connections` (Google Workspace/Microsoft 365, escopo de calendário já pedido
// desde o Gate F) E a conexão `integration_calendar_connections` (Google Calendar standalone,
// Fase 11.1, até 2 linhas por organização — compartilhada + pessoal por usuário). A ESCRITA
// (criar/editar/excluir a partir do CMCRM) é síncrona dentro do request HTTP
// (`apps/api/.../calendar-events.service.ts`), não uma activity — mesmo padrão já usado pelo
// envio SMTP da Fase 12.
// =============================================================================================

export interface CalendarPollResult {
  connectionsScanned: number;
  eventsUpserted: number;
  eventsRemoved: number;
  connectionsWithError: number;
}

/**
 * Fase 21 (doc 12 §3, Tema 8) — mesmo raciocínio de `runImapPoll`: total real de conexões
 * conhecido antes de abrir o `job_runs` (Parte C). Notificação real (Parte B) só quando algum
 * evento real foi sincronizado (`eventsUpserted > 0`) ou numa falha nova — a query já filtra
 * `status = 'conectado'`, então uma transição para `'erro'` aqui É, por construção, uma falha
 * NOVA (a conexão não entra de novo nesta lista enquanto continuar `'erro'`), sem precisar de
 * `previousStatus` explícito como em `runImapPoll` (lá a query não filtra por status).
 */
export async function runCalendarPoll(): Promise<CalendarPollResult> {
  const db = getDb();
  const organizations = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select("id").execute(),
  );

  interface PendingCalendarConnection {
    organizationId: string;
    ownerUserId: string;
    sync: () => Promise<CalendarSyncResult>;
    persist: (result: CalendarSyncResult) => Promise<void>;
    label: string;
  }
  const pending: PendingCalendarConnection[] = [];

  for (const org of organizations) {
    const workspaceConnections = await withTenant(db, { organizationId: org.id }, (trx) =>
      trx
        .selectFrom("integration_connections")
        .select([
          "id",
          "provider",
          "ms_tenant_id as msTenantId",
          "refresh_token_encrypted as refreshTokenEncrypted",
          "connected_by_user_id as connectedByUserId",
          "calendar_sync_cursor as calendarSyncCursor",
          "account_email as accountEmail",
        ])
        .where("status", "=", "conectado")
        .execute(),
    );
    for (const connection of workspaceConnections) {
      if (!connection.refreshTokenEncrypted || !connection.connectedByUserId) continue;
      if (connection.provider !== "google" && connection.provider !== "microsoft") continue;
      const source: CalendarSyncSource = {
        provider: connection.provider,
        organizationId: org.id,
        ownerUserId: connection.connectedByUserId,
        refreshTokenEncrypted: connection.refreshTokenEncrypted,
        syncCursor: connection.calendarSyncCursor,
        msTenantId: connection.msTenantId,
        connectionRef: { integrationConnectionId: connection.id, calendarConnectionId: null },
      };
      pending.push({
        organizationId: org.id,
        ownerUserId: connection.connectedByUserId,
        label: `Calendário (${connection.accountEmail ?? connection.provider})`,
        sync: () =>
          connection.provider === "google"
            ? syncGoogleCalendarSource(db, source)
            : syncMicrosoftCalendarSource(db, source),
        persist: (result) =>
          withTenant(db, { organizationId: org.id }, (trx) =>
            trx
              .updateTable("integration_connections")
              .set({
                calendar_sync_cursor: result.nextCursor,
                calendar_last_synced_at: new Date().toISOString(),
                calendar_sync_error_message: redactData(result.errorMessage),
              })
              .where("id", "=", connection.id)
              .execute(),
          ).then(() => undefined),
      });
    }

    const standaloneConnections = await withTenant(db, { organizationId: org.id }, (trx) =>
      trx
        .selectFrom("integration_calendar_connections")
        .select([
          "id",
          "user_id as userId",
          "connected_by_user_id as connectedByUserId",
          "refresh_token_encrypted as refreshTokenEncrypted",
          "sync_cursor as syncCursor",
          "account_email as accountEmail",
        ])
        .where("status", "=", "conectado")
        .execute(),
    );
    for (const connection of standaloneConnections) {
      const ownerUserId = connection.userId ?? connection.connectedByUserId;
      if (!connection.refreshTokenEncrypted || !ownerUserId) continue;
      const source: CalendarSyncSource = {
        provider: "google",
        organizationId: org.id,
        ownerUserId,
        refreshTokenEncrypted: connection.refreshTokenEncrypted,
        syncCursor: connection.syncCursor,
        connectionRef: { integrationConnectionId: null, calendarConnectionId: connection.id },
      };
      pending.push({
        organizationId: org.id,
        ownerUserId,
        label: `Calendário (${connection.accountEmail ?? "Google"})`,
        sync: () => syncGoogleCalendarSource(db, source),
        persist: (result) =>
          withTenant(db, { organizationId: org.id }, (trx) =>
            trx
              .updateTable("integration_calendar_connections")
              .set({
                sync_cursor: result.nextCursor,
                last_synced_at: new Date().toISOString(),
                status: result.status,
                error_message: redactData(result.errorMessage),
              })
              .where("id", "=", connection.id)
              .execute(),
          ).then(() => undefined),
      });
    }
  }

  const jobRunId = await startJobRun(db, "calendar_poll", pending.length);

  let connectionsScanned = 0;
  let eventsUpserted = 0;
  let eventsRemoved = 0;
  let connectionsWithError = 0;

  try {
    for (const item of pending) {
      connectionsScanned += 1;
      const result = await item.sync();
      eventsUpserted += result.eventsUpserted;
      eventsRemoved += result.eventsRemoved;
      if (result.status === "erro") connectionsWithError += 1;
      await item.persist(result);

      if (result.status === "erro" || result.eventsUpserted > 0) {
        await withTenant(db, { organizationId: item.organizationId }, (trx) => {
          const notification =
            result.status === "erro"
              ? {
                  kind: "integracao_sync",
                  title: `${item.label}: falha na sincronização`,
                  body: redactData(result.errorMessage ?? "falha ao sincronizar."),
                }
              : {
                  kind: "integracao_sync",
                  title: `${item.label}: sincronização concluída`,
                  body: `${result.eventsUpserted} evento(s) sincronizado(s).`,
                };
          return notifyUser(trx, item.organizationId, item.ownerUserId, {
            ...notification,
            route: "/app/calendar",
          });
        });
      }
      await advanceJobRun(db, jobRunId);
    }
  } catch (err) {
    await finishJobRun(
      db,
      jobRunId,
      "falhou",
      err instanceof Error ? err.message : "falha desconhecida no poll de calendário",
    );
    throw err;
  }

  await finishJobRun(db, jobRunId, "concluido");
  return { connectionsScanned, eventsUpserted, eventsRemoved, connectionsWithError };
}

// =============================================================================================
// Fase 7 do doc 14 — integração Read.ai: matching automático (webhook → `readAiMeetingIngest
// Workflow` → esta activity). Casa a reunião recebida com empresa/oportunidade real e, quando
// consegue, dispara o MESMO caminho real que já existe para reunião interna
// (`triggerMeetingAgentRun`), sem duplicar a lógica de aprovação/execução do listener.
// =============================================================================================

export interface ProcessReadAiMeetingInput {
  organizationId: string;
  readaiMeetingId: string;
}

export interface ProcessReadAiMeetingResult {
  status: "associada" | "nao_associada" | "ja_processada" | "nao_encontrada";
  opportunityId?: string | null;
  hasDualAnalysis?: boolean;
}

/** Mesma janela de tolerância usada pelo match manual (`apps/api/.../readai/read-ai.service.ts`, `DUAL_ANALYSIS_WINDOW_MS`) — mantenha as duas em sincronia. */
const READAI_DUAL_ANALYSIS_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function processReadAiMeetingActivity(
  input: ProcessReadAiMeetingInput,
): Promise<ProcessReadAiMeetingResult> {
  const db = getDb();

  const matchResult = await withTenant(
    db,
    { organizationId: input.organizationId },
    async (trx) => {
      const row = await trx
        .selectFrom("readai_meetings")
        .select([
          "id",
          "status",
          "summary",
          "transcript",
          "participants",
          "topics",
          "action_items as actionItems",
          "calendar_event_id as calendarEventId",
          "received_at as receivedAt",
        ])
        .where("id", "=", input.readaiMeetingId)
        .executeTakeFirst();
      if (!row) return { status: "nao_encontrada" as const };
      // Idempotência de nível de negócio (além do unique index de ingestão): reentrega do
      // webhook/reexecução do workflow não deve tentar casar de novo uma linha que um humano já
      // resolveu manualmente (`nao_associada` → `associada`/`descartada`) enquanto este workflow
      // ainda estava em voo.
      if (row.status !== "nao_associada") return { status: "ja_processada" as const };

      const participants = (row.participants ?? []) as ReadaiParticipant[];
      const topics = (row.topics ?? []) as ReadaiTopic[];
      const actionItems = (row.actionItems ?? []) as ReadaiActionItem[];

      // Passo 1 do plano (Fase 10, D34, migration 0065) -- match por calendarEventId: mais
      // preciso que dominio porque e um vinculo que o usuario fez de proposito
      // (PATCH /calendar-events/:id), nao uma inferencia. Roda ANTES do dominio.
      let matchedCompanyId: string | null = null;
      let matchedOpportunityId: string | null = null;
      let matchMethod:
        "automatico_evento_calendario" | "automatico_dominio_e_oportunidade_unica" | null = null;
      if (row.calendarEventId) {
        const linkedEvents = await trx
          .selectFrom("calendar_events")
          .select(["company_id as companyId", "opportunity_id as opportunityId"])
          .where("external_id", "=", row.calendarEventId)
          .where("opportunity_id", "is not", null)
          .execute();
        const distinctOpportunityIds = [...new Set(linkedEvents.map((e) => e.opportunityId))];
        if (distinctOpportunityIds.length === 1) {
          matchedOpportunityId = distinctOpportunityIds[0]!;
          matchedCompanyId = linkedEvents[0]!.companyId;
          matchMethod = "automatico_evento_calendario";
        }
      }

      // Passo 2 do plano -- dominio unico + oportunidade aberta unica (fallback quando o passo 1
      // nao resolveu: sem calendarEventId, sem calendar_events vinculado, ou vinculo ambiguo).
      if (!matchedOpportunityId) {
        const domains = extractCandidateDomains(participants, PUBLIC_WEBMAIL_DOMAINS);
        if (domains.length > 0) {
          const companies = await trx
            .selectFrom("companies")
            .select(["id"])
            .where("domain", "in", domains)
            .execute();
          const distinctCompanyIds = [...new Set(companies.map((c) => c.id))];
          if (distinctCompanyIds.length === 1) matchedCompanyId = distinctCompanyIds[0]!;
        }

        if (matchedCompanyId) {
          const openOpportunities = await trx
            .selectFrom("opportunities")
            .select(["id"])
            .where("company_id", "=", matchedCompanyId)
            .where("status", "=", "aberta")
            .$call(whereOpportunityNotDeleted)
            .execute();
          if (openOpportunities.length === 1) {
            matchedOpportunityId = openOpportunities[0]!.id;
            matchMethod = "automatico_dominio_e_oportunidade_unica";
          }
        }
      }

      // Passo 3 -- nenhum sinal automatico seguro: fica na fila de resolucao manual.
      if (!matchedCompanyId || !matchedOpportunityId || !matchMethod) {
        return { status: "nao_associada" as const };
      }

      // Passo 6 — casado: cria (ou reaproveita) a linha real de `meetings`.
      const receivedAt = new Date(row.receivedAt as unknown as string);
      const windowStart = new Date(receivedAt.getTime() - READAI_DUAL_ANALYSIS_WINDOW_MS);
      const windowEnd = new Date(receivedAt.getTime() + READAI_DUAL_ANALYSIS_WINDOW_MS);

      const existingMeeting = await trx
        .selectFrom("meetings")
        .leftJoin("readai_meetings as other", "other.meeting_id", "meetings.id")
        .select(["meetings.id as id", "meetings.briefing_summary as briefingSummary"])
        .where("meetings.opportunity_id", "=", matchedOpportunityId)
        .where("meetings.record_kind", "=", "reuniao")
        .where("meetings.status", "=", "processada")
        .where("meetings.created_at", ">=", windowStart)
        .where("meetings.created_at", "<=", windowEnd)
        .where("other.id", "is", null)
        .orderBy("meetings.created_at", "desc")
        .executeTakeFirst();

      let meetingId: string;
      let hasDualAnalysis: boolean;
      if (existingMeeting) {
        // Dupla análise real: a reunião JÁ foi processada pelo pipeline interno do CMCRM. Nunca
        // sobrescreve o briefing interno já existente.
        meetingId = existingMeeting.id;
        hasDualAnalysis = Boolean(existingMeeting.briefingSummary);
      } else {
        meetingId = randomUUID();
        await trx
          .insertInto("meetings")
          .values({
            id: meetingId,
            organization_id: input.organizationId,
            title: `Reunião via Read.ai — ${receivedAt.toLocaleDateString("pt-BR")}`,
            kind: "externa",
            record_kind: "reuniao",
            company_id: matchedCompanyId,
            opportunity_id: matchedOpportunityId,
            scheduled_at: receivedAt.toISOString(),
            attendee_names: participants.map((p) => p.name),
            status: "processada",
            transcript_text: row.transcript ?? null,
            transcript_provider: "read.ai",
            briefing_summary: composeReadaiBriefingSummary(row.summary, participants, topics),
            briefing_action_items: composeReadaiActionItems(actionItems),
            created_by_user_id: null,
          })
          .execute();
        hasDualAnalysis = false;
      }

      await trx
        .updateTable("readai_meetings")
        .set({
          meeting_id: meetingId,
          company_id: matchedCompanyId,
          opportunity_id: matchedOpportunityId,
          status: "associada",
          matched_at: new Date().toISOString(),
          matched_by_user_id: null,
          match_method: matchMethod,
          has_dual_analysis: hasDualAnalysis,
        })
        .where("id", "=", row.id)
        .execute();

      return { status: "associada" as const, opportunityId: matchedOpportunityId, hasDualAnalysis };
    },
  );

  // Fora da transação de propósito (mesma disciplina de `persistMeetingResultActivity`):
  // iniciar o workflow do agente é I/O externo (Temporal), nunca deve segurar o COMMIT do match
  // já persistido. Regra de dedup do plano: `hasDualAnalysis` true significa que o pipeline
  // interno JÁ disparou o agente `reunioes` quando processou aquela reunião — disparar de novo
  // pagaria uma segunda chamada de IA pelos MESMOS dados e geraria uma segunda aprovação
  // duplicada.
  if (
    matchResult.status === "associada" &&
    matchResult.opportunityId &&
    !matchResult.hasDualAnalysis
  ) {
    await triggerMeetingAgentRun(db, input.organizationId, matchResult.opportunityId);
  }

  return matchResult;
}

// =============================================================================================
// F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o envio ao PreSales.
//
// Fronteira fina de propósito: a lógica mora em `presales/delivery.ts`, que é testável sem
// Temporal. Aqui ficam só o `getDb()` e o nome pelo qual o workflow chama.
// =============================================================================================

export interface EntregarDemandaInput {
  organizationId: string;
  demandId: string;
}

export async function entregarDemandaPresalesActivity(
  input: EntregarDemandaInput,
): Promise<EntregaResultado> {
  return entregarDemanda(getDb(), input);
}

export interface SubirDocumentoInput {
  organizationId: string;
  demandDocumentId: string;
}

export async function subirDocumentoPresalesActivity(
  input: SubirDocumentoInput,
): Promise<UploadResultado> {
  return subirDocumento(getDb(), input);
}

export async function marcarEntregaEsgotadaPresalesActivity(
  input: EntregarDemandaInput & { causa: string },
): Promise<void> {
  await marcarEntregaEsgotada(getDb(), input);
}

export async function marcarUploadEsgotadoPresalesActivity(
  input: SubirDocumentoInput & { causa: string },
): Promise<void> {
  await marcarUploadEsgotado(getDb(), input);
}

export async function marcarAtualizacaoEsgotadaPresalesActivity(
  input: Parameters<typeof marcarAtualizacaoEsgotada>[1],
): Promise<void> {
  await marcarAtualizacaoEsgotada(getDb(), input);
}

export async function marcarCancelamentoEsgotadoPresalesActivity(
  input: Parameters<typeof marcarCancelamentoEsgotado>[1],
): Promise<void> {
  await marcarCancelamentoEsgotado(getDb(), input);
}

export async function reconciliarDemandaPresalesActivity(
  input: EntregarDemandaInput,
): Promise<{ ok: boolean; status: number; remoteStatus: string | null }> {
  return reconciliarDemanda(getDb(), input);
}

/** Nunca lança: a conferência não pode derrubar o heartbeat. */
async function conferirCatalogosDeVerticais(db: ReturnType<typeof getDb>): Promise<void> {
  try {
    const organizations = await withScheduler(db, (trx) =>
      trx.selectFrom("organizations").select("id").execute(),
    );
    for (const { id } of organizations) {
      try {
        await sincronizarCatalogoDeVerticais(db, id);
      } catch (erro) {
        logger.warn(
          { erro: erro instanceof Error ? erro.message : String(erro) },
          "0174: falha ao enviar a lista de verticais",
        );
      }
    }
  } catch (erro) {
    logger.warn(
      { erro: erro instanceof Error ? erro.message : String(erro) },
      "0174: falha na conferência da lista de verticais",
    );
  }
}

export async function presalesVerticalCatalogSyncActivity(input: {
  organizationId: string;
}): Promise<string> {
  return sincronizarCatalogoDeVerticais(getDb(), input.organizationId);
}

export async function verificarParPresalesActivity(): Promise<{
  ok: boolean;
  status: number;
  queueEnabled: boolean | null;
  erro: string | null;
}> {
  return verificarParDoPresales(getDb());
}

// F7 do doc 16 — o ciclo de vida. Mesma fronteira fina: a lógica vive em `presales/delivery.ts`.

export interface AtualizarDemandaInput {
  organizationId: string;
  demandId: string;
  idempotencyKey: string;
  corpo: unknown;
}

export async function atualizarDemandaPresalesActivity(
  input: AtualizarDemandaInput,
): Promise<AtualizacaoResultado> {
  return atualizarDemandaNoPresales(getDb(), input);
}

export interface CancelarDemandaInput {
  organizationId: string;
  cancellationId: string;
}

export async function cancelarDemandaPresalesActivity(
  input: CancelarDemandaInput,
): Promise<CancelamentoResultado> {
  return cancelarDemandaNoPresales(getDb(), input);
}

export interface ExpurgarInput {
  reason: "retention" | "data_subject_request";
  targets: Array<{ kind: "document" | "company"; crm_id: string }>;
}

export async function expurgarPresalesActivity(input: ExpurgarInput): Promise<ExpurgoResultado> {
  return expurgarNoPresales(getDb(), input);
}

// =============================================================================================
// U-CRMB-22 onda 2 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — motor de automação. Mesma
// fronteira fina de `atualizarDemandaPresalesActivity`/`verificarParDoPresalesActivity` acima:
// a lógica real vive em `automations/sweep.ts`, esta activity só resolve `getDb()` e delega.
// =============================================================================================
import { runAutomationSweep, type AutomationSweepResult } from "./automations/sweep.js";
export type { AutomationSweepResult };

export async function runAutomationSweepActivity(): Promise<AutomationSweepResult> {
  return runAutomationSweep(getDb());
}

import {
  runAutomationDateSweep,
  type AutomationDateSweepResult,
} from "./automations/date-sweep.js";
export type { AutomationDateSweepResult };

export async function runAutomationDateSweepActivity(): Promise<AutomationDateSweepResult> {
  return runAutomationDateSweep(getDb());
}

// =============================================================================================
// IAcache (D17, C3) — envio do outbox de uso offline ao CMSaaS (`POST /api/ai-proxy/usage-batch`).
// Schedule do Temporal ao lado do heartbeat; só envia depois de um heartbeat BEM-SUCEDIDO (o
// CMSaaS está de fato no ar e a credencial vale). Protocolo: desenho-iacache-keyset.md §3.
// =============================================================================================

export interface IacacheUsageBatchResult {
  enviados: number;
  lotes: number;
  apagados: number;
  mortos: number;
  parou?: "sem_heartbeat_ok" | "sem_chave" | "sem_instalacao" | "falha_de_envio" | "vazio";
}

const IACACHE_MAX_LOTES_POR_RODADA = 20;

/** Um POST do `usage-batch`. Falha de rede vira status 0: o lote segue congelado e volta igual no ciclo seguinte. */
async function enviarUsageBatch(
  baseUrl: string,
  apiKey: string,
  installationId: string,
  corpo: string,
): Promise<{ status: number; dados: unknown }> {
  try {
    const resp = await fetch(`${baseUrl}/api/ai-proxy/usage-batch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-Usage-Signature": assinarUsageBatch(apiKey, installationId, corpo),
      },
      body: corpo,
      signal: AbortSignal.timeout(30_000),
    });
    return { status: resp.status, dados: await resp.json().catch(() => null) };
  } catch {
    return { status: 0, dados: null };
  }
}

export async function runIacacheUsageBatch(): Promise<IacacheUsageBatchResult> {
  const db = getDb();
  const resultado: IacacheUsageBatchResult = { enviados: 0, lotes: 0, apagados: 0, mortos: 0 };
  const status = await db
    .selectFrom("platform_installation_status")
    .select(["last_heartbeat_ok", "installation_id"])
    .where("id", "=", "singleton")
    .executeTakeFirst();
  if (!status?.last_heartbeat_ok) return { ...resultado, parou: "sem_heartbeat_ok" };
  if (!status.installation_id) return { ...resultado, parou: "sem_instalacao" };
  const { apiKey } = await resolveCmsaasApiKey(db);
  if (!apiKey) return { ...resultado, parou: "sem_chave" };
  const baseUrl = process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01";

  for (let i = 0; i < IACACHE_MAX_LOTES_POR_RODADA; i += 1) {
    const lote = await proximoLote(db);
    if (!lote) return { ...resultado, parou: resultado.lotes === 0 ? "vazio" : undefined };
    // `sent_at` muda no reenvio; `batch_id` e o conteúdo dos itens, não.
    const corpo = montarCorpoDoLote(lote, status.installation_id, new Date());
    const { status: httpStatus, dados } = await enviarUsageBatch(
      baseUrl,
      apiKey,
      status.installation_id,
      corpo,
    );
    const desfecho = decidirDesfechoDoLote(
      httpStatus,
      dados,
      lote.linhas.map((l) => l.item_id),
      await tentativasDoLote(db, lote),
    );
    await aplicarDesfechoDoLote(db, lote, desfecho);
    resultado.lotes += 1;
    if (desfecho.tipo === "concluido") {
      resultado.enviados += lote.linhas.length;
      resultado.apagados += desfecho.apagar.length;
      resultado.mortos += desfecho.mortos.length;
      if (desfecho.mortos.length)
        logger.warn(
          {
            batch: lote.batchId,
            recusados: desfecho.mortos.map((m) => ({ item: m.itemId, motivo: m.motivo })),
          },
          "iacache: itens recusados pelo CMSaaS ficam mortos no outbox",
        );
    } else if (desfecho.tipo === "tentar_depois") {
      logger.warn(
        { batch: lote.batchId, erro: desfecho.erro },
        "iacache: usage-batch não foi aceito; tenta no próximo ciclo",
      );
      return { ...resultado, parou: "falha_de_envio" };
    }
  }
  return resultado;
}

export async function runTenantExportActivity(
  input: TenantExportInput,
): Promise<DesfechoDaExportacao> {
  const db = getDb();
  const jobRunId = await startJobRun(db, "exportacao_organizacao", EXPORTED_TABLES.length);
  let feitas = 0;
  try {
    const desfecho = await runTenantExport({
      db,
      storageRoot: raizDoArmazenamento(),
      input,
      aoProgredir: async (prontas) => {
        Context.current().heartbeat(prontas);
        if (prontas === feitas) return;
        feitas = prontas;
        await db
          .updateTable("job_runs")
          .set({ completed_steps: prontas })
          .where("id", "=", jobRunId)
          .execute();
      },
    });
    await finishJobRun(db, jobRunId, "concluido");
    return desfecho;
  } catch (erro) {
    await finishJobRun(db, jobRunId, "falhou");
    throw erro;
  }
}

export async function falharExportacaoActivity(input: TenantExportInput): Promise<void> {
  await falharExportacao(getDb(), raizDoArmazenamento(), input);
}

export async function expirarExportacaoActivity(input: TenantExportInput): Promise<void> {
  await expirarExportacao(getDb(), raizDoArmazenamento(), input);
}

function raizDoArmazenamento(): string {
  const raiz = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!raiz) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");
  return raiz;
}

/**
 * Resposta perdida: consulta pela chave o que ficou sem desfecho e libera, liquida ou espera,
 * para nada ficar preso no ciclo. Não chama fornecedor e não gasta IA.
 */
export async function conciliarReservasDeIaActivity(): Promise<{
  liquidadas: number;
  liberadas: number;
}> {
  const total = { liquidadas: 0, liberadas: 0 };
  const { apiKey } = await resolveCmsaasApiKey(getDb());
  if (!apiKey) return total;
  const plataforma = { baseUrl: process.env.CMSAAS_BASE_URL ?? "https://saasmanager-01", apiKey };
  const orgs = await withScheduler(getDb(), (trx) =>
    trx.selectFrom("organizations").select("id").execute(),
  );
  for (const org of orgs) {
    const r = await conciliarReservasDeIa(getDb(), org.id, (chave) =>
      consultarDesfecho(plataforma, chave),
    );
    total.liquidadas += r.liquidadas;
    total.liberadas += r.liberadas;
  }
  return total;
}

export async function entregarMensagemPresalesActivity(
  input: MensagemInput,
): Promise<DesfechoDaMensagem> {
  return entregarMensagem(getDb(), input);
}

export async function entregarAvisoDeEsquecimentoActivity(input: AvisoInput): Promise<string> {
  return entregarAvisoDeEsquecimento(getDb(), input);
}
