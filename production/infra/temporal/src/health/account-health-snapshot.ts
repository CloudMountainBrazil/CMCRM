import { sql, type Kysely } from "kysely";
import { closingDates, withScheduler, withTenant, situacaoDoPrazo, type Database, diaDaOrganizacao } from "db";

/**
 * Snapshot diário de saúde POR CONTA (doc 14 §2 Fase 6, escopo 1 e 2).
 *
 * Mesma disciplina de `capturePipelineHealthSnapshots` (Fase 5), e pela mesma razão declarada
 * lá: grava **contador bruto, nunca veredito**. O score 0-100 sai de `assessAccountHealth()`
 * (que vive em `apps/api`, junto com toda a regra de negócio) na LEITURA — é o que permite ao
 * Meu Dia dizer "esta conta caiu de 72 para 48" comparando dois dias com a MESMA regra, mesmo
 * que o peso de um fator mude amanhã.
 *
 * ⚠ **Só contas com algo a acompanhar.** Rodar sobre todas as empresas de todos os tenants
 * gravaria milhares de linhas por dia de contas sem oportunidade, sem contato e sem interação —
 * volume sem informação. Entra quem tem oportunidade aberta, interação registrada ou é conta
 * estratégica.
 */
export interface AccountHealthSnapshotResult {
  organizationsScanned: number;
  accountsScanned: number;
  snapshotsWritten: number;
  errors: string[];
}

const IRREGULAR_STATUSES = ["BAIXADA", "INAPTA", "SUSPENSA", "NULA"];

export async function captureAccountHealthSnapshots(
  db: Kysely<Database>,
  organizationId?: string,
): Promise<AccountHealthSnapshotResult> {
  const organizations = await withScheduler(db, async (trx) => {
    let query = trx.selectFrom("organizations").select(["id"]);
    if (organizationId) query = query.where("id", "=", organizationId);
    return query.execute();
  });

  const result: AccountHealthSnapshotResult = {
    organizationsScanned: organizations.length,
    accountsScanned: 0,
    snapshotsWritten: 0,
    errors: [],
  };

  for (const organization of organizations) {
    try {
      await withTenant(db, { organizationId: organization.id }, async (trx) => {
        const fuso = (
          await trx
            .selectFrom("organizations")
            .select("timezone")
            .where("id", "=", organization.id)
            .executeTakeFirst()
        )?.timezone;
        const rows = await sql<{
          company_id: string;
          open_opportunities: string;
          open_value: string;
          open_without_next_action: string;
          open_overdue_close: string;
          open_stale_21d: string;
          won_12m: string;
          lost_12m: string;
          contacts_total: string;
          contacts_with_decision_role: string;
          contacts_hostile_without_plan: string;
          days_since_last_interaction: string | null;
          registration_irregular: boolean;
          has_owner: boolean;
          open_tasks: string;
          /** Candidatas; quem decide o atraso é `situacaoDoPrazo`. */
          overdue_tasks: string[];
          meetings_90d: string;
        }>`
          select
            c.id as company_id,
            count(o.id) filter (where o.status = 'aberta') as open_opportunities,
            coalesce(sum(o.value) filter (where o.status = 'aberta'), 0) as open_value,
            count(o.id) filter (where o.status = 'aberta' and (o.next_action is null or o.next_action = '')) as open_without_next_action,
            count(o.id) filter (where o.status = 'aberta' and o.expected_close_date < ${diaDaOrganizacao(fuso)}::date) as open_overdue_close,
            count(o.id) filter (where o.status = 'aberta' and o.updated_at < now() - interval '21 days') as open_stale_21d,
            count(o.id) filter (where o.status = 'ganha' and fechamento.closed_at >= now() - interval '365 days') as won_12m,
            count(o.id) filter (where o.status = 'perdida' and fechamento.closed_at >= now() - interval '365 days') as lost_12m,
            (select count(*) from company_people cp join people p on p.id = cp.person_id where cp.company_id = c.id and p.status = 'ativo') as contacts_total,
            (select count(*) from company_people cp join people p on p.id = cp.person_id where cp.company_id = c.id and p.status = 'ativo' and p.decision_role is not null) as contacts_with_decision_role,
            (select count(*) from company_people cp join people p on p.id = cp.person_id
              where cp.company_id = c.id and p.status = 'ativo' and p.stance in ('opositor', 'cetico') and p.decision_role is not null
                and not exists (select 1 from tasks t where t.person_id = p.id and t.status = 'aberta')) as contacts_hostile_without_plan,
            (select case when max(greatest(c.last_interaction_at, (select max(a.occurred_at) from activities a where a.company_id = c.id))) is null
                    then null
                    else floor(extract(epoch from (now() - max(greatest(c.last_interaction_at, (select max(a.occurred_at) from activities a where a.company_id = c.id))))) / 86400)::text end) as days_since_last_interaction,
            (upper(f_unaccent(coalesce(c.registration_status, ''))) = any(${IRREGULAR_STATUSES})) as registration_irregular,
            (c.owner_user_id is not null) as has_owner,
            (select count(*) from tasks t where t.company_id = c.id and t.status = 'aberta') as open_tasks,
            (select coalesce(json_agg(t.due_at), '[]') from tasks t where t.company_id = c.id and t.status = 'aberta' and t.due_at < now()) as overdue_tasks,
            (select count(*) from meetings m where m.company_id = c.id and m.scheduled_at >= now() - interval '90 days' and m.situation not in ('cancelada', 'nao_realizada')) as meetings_90d
          from companies c
          left join opportunities o on o.company_id = c.id and o.deleted_at is null and o.kind = 'standard'
          left join ${closingDates(trx)} as fechamento on fechamento.opportunity_id = o.id
          group by c.id
          having
            count(o.id) filter (where o.status = 'aberta') > 0
            or bool_or(c.is_strategic)
            or max(c.last_interaction_at) is not null
        `.execute(trx);

        result.accountsScanned += rows.rows.length;

        for (const row of rows.rows) {
          const metrics = {
            openOpportunities: Number(row.open_opportunities),
            openOpportunitiesValue: Number(row.open_value),
            openOpportunitiesWithoutNextAction: Number(row.open_without_next_action),
            openOpportunitiesOverdueClose: Number(row.open_overdue_close),
            openOpportunitiesStale21d: Number(row.open_stale_21d),
            wonOpportunities12m: Number(row.won_12m),
            lostOpportunities12m: Number(row.lost_12m),
            contactsTotal: Number(row.contacts_total),
            contactsWithDecisionRole: Number(row.contacts_with_decision_role),
            contactsHostileWithoutPlan: Number(row.contacts_hostile_without_plan),
            daysSinceLastInteraction:
              row.days_since_last_interaction === null ? null : Number(row.days_since_last_interaction),
            registrationIrregular: Boolean(row.registration_irregular),
            hasOwner: Boolean(row.has_owner),
            openTasks: Number(row.open_tasks),
            overdueTasks: row.overdue_tasks.filter(
              (dueAt) => situacaoDoPrazo(dueAt, fuso).atrasada,
            ).length,
            meetings90d: Number(row.meetings_90d),
          };

          await trx
            .insertInto("account_health_snapshots")
            .values({
              organization_id: organization.id,
              company_id: row.company_id,
              captured_on: new Date().toISOString().slice(0, 10),
              metrics: JSON.stringify(metrics),
            })
            .onConflict((oc) =>
              oc
                .columns(["organization_id", "company_id", "captured_on"])
                .doUpdateSet({ metrics: JSON.stringify(metrics), updated_at: new Date().toISOString() }),
            )
            .execute();
          result.snapshotsWritten += 1;
        }
      });
    } catch (err) {
      result.errors.push(
        `organização ${organization.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return result;
}
