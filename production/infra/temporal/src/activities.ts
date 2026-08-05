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
