import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { createDb, createPool, withScheduler, withTenant, type Database } from "db";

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
