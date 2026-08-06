import { randomUUID } from "node:crypto";
import { ApplicationFailure } from "@temporalio/common";
import { sql, type Kysely } from "kysely";
import { createDb, createPool, withScheduler, withTenant, type Database } from "db";
import { readStoredObject } from "./storage/filesystem-storage.js";
import { scanWithClamav, type ScanResult } from "./scan/clamav-docker-scan.js";
import { extractPdfText } from "./documents/pdf.js";
import { chunkDocument, DEFAULT_CHUNKING_OPTIONS } from "./documents/chunking.js";
import { embedTexts } from "./documents/embeddings.js";
import { generateMeetingBriefing } from "./documents/briefing.js";
import { transcribeWithOpenAiWhisper } from "./transcription/openai-whisper.js";
import { createGoogleOAuth2Client, getGmailProfileEmailAddress, loadGoogleOAuthEnvConfig, refreshGoogleAccessToken, watchCalendar, watchGmail } from "./integrations/google-adapter.js";
import {
  GraphThrottledError,
  createGraphSubscription,
  createMicrosoftConfidentialClient,
  graphGetDelta,
  loadMicrosoftOAuthEnvConfig,
  refreshMicrosoftAccessToken,
  renewGraphSubscription,
} from "./integrations/microsoft-adapter.js";
import { decryptSecret, encryptSecret } from "./integrations/token-crypto.js";

/**
 * Regra determinística (doc 07 §2.19, portada de
 * `prototype/packages/spike-05-ai-runtime/src/rules/leadReassignRule.ts` — as funções puras
 * `evaluateLeadReassignRule`/`evaluateSlaAlertRule` viram, aqui, consultas reais contra o
 * Postgres real, executadas pela activity do Temporal (ADR 0003), nunca pelo frontend
 * (premissa operacional backend-first do doc 07 §2.19: "nenhuma execução longa pode depender
 * da aba do navegador continuar aberta"). Thresholds default idênticos ao spike original.
 */
const REASSIGN_THRESHOLD_DAYS = Number(process.env.SLA_REASSIGN_THRESHOLD_DAYS ?? 14);
const ALERT_THRESHOLD_DAYS = Number(process.env.SLA_ALERT_THRESHOLD_DAYS ?? 7);

let dbInstance: Kysely<Database> | undefined;

function getDb(): Kysely<Database> {
  if (!dbInstance) {
    const connectionString = process.env.APP_DATABASE_URL;
    if (!connectionString) throw new Error("APP_DATABASE_URL ausente (worker do Temporal precisa do mesmo .env do apps/api)");
    dbInstance = createDb(createPool(connectionString, 5));
  }
  return dbInstance;
}

export interface SlaSweepResult {
  organizationsScanned: number;
  reassignments: number;
  alerts: number;
}

/**
 * Única activity da Fase 3 (doc 10 §3) — roda periodicamente via Temporal Schedule
 * (`ensure-schedule.ts`), nunca via cron/polling do frontend. `withScheduler()` (packages/
 * db, novo nesta fase) é a única leitura de `organizations` fora de um tenant — enumera
 * todos os tenants para varrer; o resto roda sob `withTenant()` normal, por organização.
 */
export async function runSlaSweep(): Promise<SlaSweepResult> {
  const db = getDb();
  const organizations = await withScheduler(db, (trx) => trx.selectFrom("organizations").select("id").execute());

  let reassignments = 0;
  let alerts = 0;

  for (const org of organizations) {
    await withTenant(db, { organizationId: org.id }, async (trx) => {
      const stalled = await trx
        .selectFrom("opportunities")
        .select(["id", "owner_user_id as ownerUserId", "last_contact_at as lastContactAt"])
        .where("status", "=", "aberta")
        .where(sql<boolean>`last_contact_at < now() - (${ALERT_THRESHOLD_DAYS} || ' days')::interval`)
        .execute();

      for (const opportunity of stalled) {
        const daysSinceLastContact = Math.floor((Date.now() - new Date(opportunity.lastContactAt).getTime()) / 86_400_000);

        if (daysSinceLastContact > REASSIGN_THRESHOLD_DAYS) {
          const alreadyReassigned = await trx
            .selectFrom("sla_events")
            .select("id")
            .where("opportunity_id", "=", opportunity.id)
            .where("kind", "=", "reatribuicao")
            .where("created_at", ">", opportunity.lastContactAt)
            .executeTakeFirst();

          if (!alreadyReassigned && opportunity.ownerUserId) {
            const owner = await trx.selectFrom("users").select("team_id as teamId").where("id", "=", opportunity.ownerUserId).executeTakeFirst();
            const team = owner?.teamId
              ? await trx.selectFrom("teams").select("manager_user_id as managerUserId").where("id", "=", owner.teamId).executeTakeFirst()
              : undefined;
            const newOwnerId = team?.managerUserId;

            if (newOwnerId && newOwnerId !== opportunity.ownerUserId) {
              await trx.updateTable("opportunities").set({ owner_user_id: newOwnerId }).where("id", "=", opportunity.id).execute();
              await trx
                .insertInto("sla_events")
                .values({
                  organization_id: org.id,
                  opportunity_id: opportunity.id,
                  kind: "reatribuicao",
                  days_since_last_contact: daysSinceLastContact,
                  previous_owner_user_id: opportunity.ownerUserId,
                  new_owner_user_id: newOwnerId,
                  detail: `reatribuída ao gestor da equipe após ${daysSinceLastContact} dias sem contato (limite: ${REASSIGN_THRESHOLD_DAYS})`,
                })
                .execute();
              reassignments += 1;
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
              detail: `${daysSinceLastContact} dias sem contato (limite: ${ALERT_THRESHOLD_DAYS})`,
            })
            .execute();
          alerts += 1;
        }
      }
    });
  }

  return { organizationsScanned: organizations.length, reassignments, alerts };
}

export interface IngestWhatsappMessageInput {
  organizationId: string;
  waId: string;
  contactName: string | null;
  waMessageId: string;
  body: string;
  occurredAt: string;
}

export interface IngestWhatsappMessageResult {
  communicationId: string;
  deduplicated: boolean;
}

/**
 * Fase 5 (doc 10 §3): única activity de `communications` — webhook responde rápido ao Meta
 * (verificação de assinatura + resolução de tenant por `phone_number_id`, síncrono no
 * controller Nest) e delega o trabalho pesado (upsert de thread + inserção de mensagem) a
 * esta activity, mesmo padrão backend-first de `runSlaSweep` (doc 09 §1: nenhuma execução
 * longa pode depender do request HTTP continuar aberto). Idempotência real contra reentrega
 * do webhook da Meta (ADR 0007 §4.4, retry): checa `wa_message_id` antes de inserir — não
 * usa `onConflict` porque o índice único de `wa_message_id` é parcial (`where wa_message_id
 * is not null`), e `ON CONFLICT` do Postgres não casa automaticamente com índice parcial sem
 * repetir o predicado — checagem explícita evita esse detalhe sutil.
 */
export async function ingestWhatsappMessage(input: IngestWhatsappMessageInput): Promise<IngestWhatsappMessageResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const existingMessage = await trx
      .selectFrom("communication_messages")
      .select(["id", "communication_id as communicationId"])
      .where("wa_message_id", "=", input.waMessageId)
      .executeTakeFirst();
    if (existingMessage) {
      return { communicationId: existingMessage.communicationId, deduplicated: true };
    }

    const occurredAtIso = new Date(Number(input.occurredAt) * 1000).toISOString();
    const preview = input.body.length > 140 ? `${input.body.slice(0, 140)}…` : input.body;

    const existingThread = await trx
      .selectFrom("communications")
      .select(["id", "status"])
      .where("channel", "=", "whatsapp")
      .where("contact_phone", "=", input.waId)
      .orderBy("created_at", "desc")
      .limit(1)
      .executeTakeFirst();

    let communicationId: string;
    if (existingThread) {
      communicationId = existingThread.id;
      await trx
        .updateTable("communications")
        .set({
          // Mensagem inbound nova reabre uma thread resolvida — nunca deixa mensagem real
          // "perdida" numa conversa marcada como encerrada.
          status: existingThread.status === "resolvida" ? "aguardando_humano" : existingThread.status,
          last_message_at: occurredAtIso,
          last_message_preview: preview,
          contact_name: input.contactName ?? undefined,
        })
        .where("id", "=", communicationId)
        .execute();
    } else {
      communicationId = randomUUID();
      await trx
        .insertInto("communications")
        .values({
          id: communicationId,
          organization_id: input.organizationId,
          channel: "whatsapp",
          contact_phone: input.waId,
          contact_name: input.contactName,
          status: "aguardando_humano",
          last_message_at: occurredAtIso,
          last_message_preview: preview,
        })
        .execute();
    }

    await trx
      .insertInto("communication_messages")
      .values({
        organization_id: input.organizationId,
        communication_id: communicationId,
        direction: "inbound",
        kind: "text",
        body: input.body,
        wa_message_id: input.waMessageId,
        delivery_status: null,
        sent_at: occurredAtIso,
      })
      .execute();

    return { communicationId, deduplicated: false };
  });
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
  if (!root) throw new Error("FILESYSTEM_STORAGE_ROOT ausente (worker do Temporal precisa do mesmo .env de apps/api)");
  return root;
}

function requireOpenAiKey(): string {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY ausente — reaproveitado do Spike 5, ver ADR 0010 §3");
  return apiKey;
}

// --- documents ---------------------------------------------------------------------------

export interface ScanDocumentInput {
  organizationId: string;
  storageKey: string;
}

/**
 * Scan REAL via ClamAV em Docker (`cmcrm-prod-clamav`, subido nesta fase) — `docker cp` +
 * `docker exec clamdscan` contra o arquivo já em disco, nunca uma simulação (doc 00 §5 regra
 * 7). Diferente do atalho do spike (checagem de string EICAR embutida, ADR 0010 §4.3): aqui o
 * container é um serviço persistente de produção, mesma disciplina de uptime dos demais
 * `cmcrm-prod-*`.
 */
export async function scanDocumentActivity(input: ScanDocumentInput): Promise<ScanResult> {
  const containerName = process.env.CLAMAV_CONTAINER_NAME ?? "cmcrm-prod-clamav";
  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
  return scanWithClamav(containerName, data);
}

export interface ExtractAndChunkDocumentResult {
  numPages: number;
  chunks: ReturnType<typeof chunkDocument>;
}

/** Extração real de PDF (`pdfjs-dist`) + chunking com overlap (ADR 0010 §4.4/§4.5). */
export async function extractAndChunkDocumentActivity(input: ScanDocumentInput): Promise<ExtractAndChunkDocumentResult> {
  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
  const extracted = await extractPdfText(data);
  const chunks = chunkDocument(extracted, DEFAULT_CHUNKING_OPTIONS);
  return { numPages: extracted.numPages, chunks };
}

export interface EmbedDocumentChunksResult {
  vectors: number[][];
  totalCostUsd: number;
}

/** Embeddings reais via OpenAI `text-embedding-3-small` (ADR 0010 §4.6), mesma credencial do Spike 5. */
export async function embedDocumentChunksActivity(input: { texts: string[] }): Promise<EmbedDocumentChunksResult> {
  if (input.texts.length === 0) return { vectors: [], totalCostUsd: 0 };
  const { vectors, usage } = await embedTexts(requireOpenAiKey(), input.texts);
  return { vectors, totalCostUsd: usage.costUsd };
}

export interface PersistDocumentResultInput {
  organizationId: string;
  documentId: string;
  status: "processado" | "infectado" | "falha";
  scanVerdict: ScanResult["verdict"];
  checksumSha256?: string;
  detectedMimeType?: string;
  numPages?: number;
  embeddedChunks?: number;
  totalEmbeddingCostUsd?: number;
  errorMessage?: string;
  chunks?: Array<{ index: number; page: number; startOffset: number; endOffset: number; text: string }>;
  vectors?: number[][];
}

/**
 * Persiste o resultado real da pipeline (doc 10 §3 "ver o resultado da extração/embeddings
 * persistido") — `document_chunks.embedding` gravado via cast explícito `::vector` (pgvector
 * exige o cast explícito para o parâmetro vindo do driver `pg`, mesmo padrão documentado pelo
 * pgvector para inserção via texto `'[...]'::vector`, HNSW já criado na migration 0008).
 */
export async function persistDocumentResultActivity(input: PersistDocumentResultInput): Promise<void> {
  const db = getDb();
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("documents")
      .set({
        status: input.status,
        scan_verdict: input.scanVerdict,
        checksum_sha256: input.checksumSha256 ?? null,
        detected_mime_type: input.detectedMimeType ?? null,
        num_pages: input.numPages ?? null,
        num_chunks: input.chunks?.length ?? 0,
        embedded_chunks: input.embeddedChunks ?? 0,
        total_embedding_cost_usd: input.totalEmbeddingCostUsd ?? 0,
        error_message: input.errorMessage ?? null,
      })
      .where("id", "=", input.documentId)
      .execute();

    if (input.chunks && input.vectors) {
      for (let i = 0; i < input.chunks.length; i++) {
        const chunk = input.chunks[i]!;
        const vector = input.vectors[i];
        if (!vector) continue;
        const vectorLiteral = `[${vector.join(",")}]`;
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
            embedding_model: "text-embedding-3-small",
            embedding: sql`${vectorLiteral}::vector`,
          })
          .execute();
      }
    }
  });
}

// --- meetings -----------------------------------------------------------------------------

export interface TranscribeMeetingRecordingInput {
  organizationId: string;
  storageKey: string;
  declaredMimeType: string;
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
export async function transcribeMeetingRecordingActivity(input: TranscribeMeetingRecordingInput): Promise<TranscribeMeetingRecordingResult> {
  const data = await readStoredObject(getStorageRoot(), input.organizationId, input.storageKey);
  const { text, durationSeconds, usage } = await transcribeWithOpenAiWhisper(requireOpenAiKey(), data, input.declaredMimeType);
  return { text, provider: "openai:whisper-1", durationSeconds, costUsd: usage.costUsd };
}

export interface GenerateBriefingInput {
  title: string;
  attendeeNames: string[];
  transcript: string;
}

/** Briefing real via chamada direta à OpenAI Chat Completions (ADR 0010, doc 10 §3 Fase 6). */
export async function generateMeetingBriefingActivity(input: GenerateBriefingInput): Promise<{ summary: string; actionItems: string[] }> {
  const { briefing } = await generateMeetingBriefing(requireOpenAiKey(), input);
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

export async function persistMeetingResultActivity(input: PersistMeetingResultInput): Promise<void> {
  const db = getDb();
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("meetings")
      .set({
        status: input.status,
        transcript_text: input.transcriptText ?? null,
        transcript_provider: input.transcriptProvider ?? null,
        briefing_summary: input.briefingSummary ?? null,
        briefing_action_items: input.briefingActionItems ?? null,
        processing_error: input.errorMessage ?? null,
      })
      .where("id", "=", input.meetingId)
      .execute();
  });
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

export async function renewGmailWatchActivity(input: GoogleWatchRenewalActivityInput): Promise<WatchRenewalActivityResult> {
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
        .set({ last_renewal_error: "conexão Google sem refresh token (desconectada ou nunca conectada)." })
        .where("connection_id", "=", input.connectionId)
        .where("resource", "=", "gmail")
        .execute();
      return { expiresAtMs: null };
    }
    try {
      const config = loadGoogleOAuthEnvConfig();
      const topicName = process.env.GOOGLE_PUBSUB_TOPIC;
      if (!topicName) throw new Error("GOOGLE_PUBSUB_TOPIC ausente — necessário para o watch real do Gmail (ADR 0008).");
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      const { expirationEpochMs } = await watchGmail(client, topicName);
      await trx
        .updateTable("integration_watches")
        .set({ watch_expires_at: new Date(expirationEpochMs).toISOString(), last_renewed_at: new Date().toISOString(), last_renewal_error: null })
        .where("connection_id", "=", input.connectionId)
        .where("resource", "=", "gmail")
        .execute();
      return { expiresAtMs: expirationEpochMs };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao renovar watch do Gmail.";
      await trx.updateTable("integration_watches").set({ last_renewal_error: message }).where("connection_id", "=", input.connectionId).where("resource", "=", "gmail").execute();
      return { expiresAtMs: null };
    }
  });
}

export async function renewCalendarWatchActivity(input: GoogleWatchRenewalActivityInput): Promise<WatchRenewalActivityResult> {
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
      if (!webhookUrl) throw new Error("GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL ausente — necessário para o watch real do Calendar (ADR 0008, exige túnel HTTPS público).");
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      const channelToken = watch.clientStateEncrypted ? decryptSecret(watch.clientStateEncrypted) : randomUUID();
      const { expirationEpochMs } = await watchCalendar(client, { channelId: watch.id, webhookUrl, channelToken });
      await trx
        .updateTable("integration_watches")
        .set({ watch_expires_at: new Date(expirationEpochMs).toISOString(), last_renewed_at: new Date().toISOString(), last_renewal_error: null, client_state_encrypted: encryptSecret(channelToken) })
        .where("id", "=", watch.id)
        .execute();
      return { expiresAtMs: expirationEpochMs };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Falha ao renovar watch do Calendar.";
      await trx.updateTable("integration_watches").set({ last_renewal_error: message }).where("id", "=", watch.id).execute();
      return { expiresAtMs: null };
    }
  });
}

export interface MicrosoftSubscriptionRenewalActivityInput {
  organizationId: string;
  connectionId: string;
  resource: "graph_mail" | "graph_calendar";
}

export async function renewGraphSubscriptionActivity(input: MicrosoftSubscriptionRenewalActivityInput): Promise<WatchRenewalActivityResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted", "ms_tenant_id as msTenantId"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    const watch = await trx
      .selectFrom("integration_watches")
      .select(["id", "external_resource_id as externalResourceId", "client_state_encrypted as clientStateEncrypted"])
      .where("connection_id", "=", input.connectionId)
      .where("resource", "=", input.resource)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted || !connection.msTenantId || !watch) return { expiresAtMs: null };
    try {
      const config = loadMicrosoftOAuthEnvConfig();
      const notificationUrl = process.env.MS_GRAPH_NOTIFICATION_PUBLIC_URL;
      if (!notificationUrl) throw new Error("MS_GRAPH_NOTIFICATION_PUBLIC_URL ausente — necessário para a subscription real do Graph (ADR 0009, exige túnel HTTPS público).");
      const client = createMicrosoftConfidentialClient(config, connection.msTenantId);
      const { accessToken } = await refreshMicrosoftAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));

      if (watch.externalResourceId) {
        const renewed = await renewGraphSubscription(accessToken, watch.externalResourceId);
        await trx.updateTable("integration_watches").set({ watch_expires_at: renewed.expirationDateTime, last_renewed_at: new Date().toISOString(), last_renewal_error: null }).where("id", "=", watch.id).execute();
        return { expiresAtMs: Date.parse(renewed.expirationDateTime) };
      }

      const clientState = watch.clientStateEncrypted ? decryptSecret(watch.clientStateEncrypted) : randomUUID();
      const resourcePath = input.resource === "graph_mail" ? "/me/messages" : "/me/events";
      const created = await createGraphSubscription(accessToken, resourcePath, notificationUrl, clientState);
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
      const message = err instanceof Error ? err.message : "Falha ao renovar subscription do Graph.";
      await trx.updateTable("integration_watches").set({ last_renewal_error: message }).where("id", "=", watch.id).execute();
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
export async function ingestGoogleNotificationActivity(input: IngestGoogleNotificationInput): Promise<IngestNotificationResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx.selectFrom("integration_connections").select(["refresh_token_encrypted as refreshTokenEncrypted"]).where("id", "=", input.connectionId).executeTakeFirst();
    if (!connection?.refreshTokenEncrypted) return { messagesIngested: 0, error: "conexão Google sem refresh token." };
    try {
      const config = loadGoogleOAuthEnvConfig();
      const client = createGoogleOAuth2Client(config);
      await refreshGoogleAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      await getGmailProfileEmailAddress(client);
      return { messagesIngested: 0 };
    } catch (err) {
      return { messagesIngested: 0, error: err instanceof Error ? err.message : "Falha ao sincronizar Gmail." };
    }
  });
}

export interface IngestMicrosoftNotificationInput {
  organizationId: string;
  connectionId: string;
  resource: "graph_mail" | "graph_calendar";
}

/** PENDENTE de execução real (ADR 0009 §5): `/delta` real com `@odata.deltaLink` persistido — mesma disciplina do Google acima. */
export async function ingestMicrosoftNotificationActivity(input: IngestMicrosoftNotificationInput): Promise<IngestNotificationResult> {
  const db = getDb();
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const connection = await trx
      .selectFrom("integration_connections")
      .select(["refresh_token_encrypted as refreshTokenEncrypted", "ms_tenant_id as msTenantId"])
      .where("id", "=", input.connectionId)
      .executeTakeFirst();
    if (!connection?.refreshTokenEncrypted || !connection.msTenantId) return { messagesIngested: 0, error: "conexão Microsoft sem refresh token." };
    try {
      const config = loadMicrosoftOAuthEnvConfig();
      const client = createMicrosoftConfidentialClient(config, connection.msTenantId);
      const { accessToken } = await refreshMicrosoftAccessToken(client, decryptSecret(connection.refreshTokenEncrypted));
      const path = input.resource === "graph_mail" ? "/me/messages/delta" : "/me/events/delta";
      await graphGetDelta(accessToken, path);
      return { messagesIngested: 0 };
    } catch (err) {
      return { messagesIngested: 0, error: err instanceof Error ? err.message : "Falha ao sincronizar Microsoft Graph." };
    }
  });
}
