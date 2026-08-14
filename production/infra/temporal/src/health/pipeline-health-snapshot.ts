import { sql, type Kysely } from "kysely";
import { withScheduler, withTenant, type Database } from "db";

/**
 * Snapshot diário de saúde do pipeline e qualidade dos dados (doc 14 §2 Fase 5 escopo 5).
 *
 * O §2 pede "evolução no tempo" para Pipeline em risco e Qualidade dos dados, e nada no
 * sistema guardava o passado desses números — eram recalculados do estado atual a cada
 * request. Esta varredura grava uma linha por organização por dia em
 * `pipeline_health_snapshots` (migration 0052).
 *
 * --- Duas decisões que o desenho carrega ----------------------------------------------------
 *
 * 1. **Grava contador bruto, nunca veredito.** `opportunitiesWithRisks2Plus` e
 *    `opportunitiesWithoutNextAction` são fatos; "risco alto" é a regra
 *    `assessOpportunityRisk()`/`opportunityRiskLevel()`, que vive em `apps/api`. O worker não
 *    importa `apps/api` (depende só do workspace `db`), e reimplementar a regra aqui criaria
 *    duas cópias que divergiriam — a classe de bug que o §4.3 item 29 registra pelo nome. A
 *    leitura aplica a regra sobre os contadores.
 *
 * 2. **É SQL agregado por organização, não uma reimplementação do `AnalyticsService`.** O
 *    serviço aplica recorte de visibilidade por perfil (gestor vê a equipe, vendedor vê o
 *    dele); a série histórica é da ORGANIZAÇÃO inteira, que é o número que faz sentido comparar
 *    entre dias — e é como a tela a rotula.
 *
 * `on conflict … do update` porque a varredura pode rodar mais de uma vez no mesmo dia (retry
 * do Temporal, execução manual): o dia fica com a última medição, nunca duplicado.
 */
export interface PipelineHealthSnapshotResult {
  organizationsScanned: number;
  snapshotsWritten: number;
  errors: string[];
}

const IRREGULAR_STATUSES = ["BAIXADA", "INAPTA", "SUSPENSA", "NULA"];

export async function capturePipelineHealthSnapshots(
  db: Kysely<Database>,
  organizationId?: string,
): Promise<PipelineHealthSnapshotResult> {
  const organizations = await withScheduler(db, async (trx) => {
    let query = trx.selectFrom("organizations").select(["id"]);
    if (organizationId) query = query.where("id", "=", organizationId);
    return query.execute();
  });

  const result: PipelineHealthSnapshotResult = {
    organizationsScanned: organizations.length,
    snapshotsWritten: 0,
    errors: [],
  };

  for (const organization of organizations) {
    try {
      await withTenant(db, { organizationId: organization.id }, async (trx) => {
        const metrics = await sql<{
          opportunities_open: string;
          opportunities_open_value: string;
          opportunities_without_next_action: string;
          opportunities_without_next_action_value: string;
          opportunities_with_risks_1: string;
          opportunities_with_risks_2plus: string;
          opportunities_without_close_date: string;
          opportunities_stale_14d: string;
          people_total: string;
          people_without_phone: string;
          leads_ambiguous: string;
          companies_total: string;
          companies_without_group: string;
          companies_irregular: string;
        }>`
          select
            (select count(*) from opportunities where status = 'aberta') as opportunities_open,
            (select coalesce(sum(value), 0) from opportunities where status = 'aberta') as opportunities_open_value,
            (select count(*) from opportunities where status = 'aberta' and (next_action is null or next_action = '')) as opportunities_without_next_action,
            (select coalesce(sum(value), 0) from opportunities where status = 'aberta' and (next_action is null or next_action = '')) as opportunities_without_next_action_value,
            (select count(*) from opportunities where status = 'aberta' and coalesce(array_length(risks, 1), 0) = 1) as opportunities_with_risks_1,
            (select count(*) from opportunities where status = 'aberta' and coalesce(array_length(risks, 1), 0) >= 2) as opportunities_with_risks_2plus,
            (select count(*) from opportunities where status = 'aberta' and expected_close_date is null) as opportunities_without_close_date,
            (select count(*) from opportunities where status = 'aberta' and last_contact_at < now() - interval '14 days') as opportunities_stale_14d,
            (select count(*) from people) as people_total,
            (select count(*) from people where phones is null or cardinality(phones) = 0) as people_without_phone,
            (select count(*) from leads where ambiguous_matches is not null and jsonb_array_length(ambiguous_matches) > 0) as leads_ambiguous,
            (select count(*) from companies) as companies_total,
            (select count(*) from companies where economic_group_id is null) as companies_without_group,
            (select count(*) from companies where upper(f_unaccent(coalesce(registration_status, ''))) = any(${IRREGULAR_STATUSES})) as companies_irregular
        `.execute(trx);

        const row = metrics.rows[0];
        if (!row) return;
        const payload = {
          opportunitiesOpen: Number(row.opportunities_open),
          opportunitiesOpenValue: Number(row.opportunities_open_value),
          opportunitiesWithoutNextAction: Number(row.opportunities_without_next_action),
          opportunitiesWithoutNextActionValue: Number(row.opportunities_without_next_action_value),
          opportunitiesWithRisks1: Number(row.opportunities_with_risks_1),
          opportunitiesWithRisks2Plus: Number(row.opportunities_with_risks_2plus),
          opportunitiesWithoutCloseDate: Number(row.opportunities_without_close_date),
          opportunitiesStale14d: Number(row.opportunities_stale_14d),
          peopleTotal: Number(row.people_total),
          peopleWithoutPhone: Number(row.people_without_phone),
          leadsAmbiguous: Number(row.leads_ambiguous),
          companiesTotal: Number(row.companies_total),
          companiesWithoutGroup: Number(row.companies_without_group),
          companiesIrregular: Number(row.companies_irregular),
        };

        await sql`
          insert into pipeline_health_snapshots (organization_id, captured_on, metrics)
          values (${organization.id}, current_date, ${JSON.stringify(payload)}::jsonb)
          on conflict (organization_id, captured_on)
          do update set metrics = excluded.metrics, updated_at = now()
        `.execute(trx);
        result.snapshotsWritten += 1;
      });
    } catch (error) {
      result.errors.push(
        `${organization.id}: ${error instanceof Error ? error.message : "erro desconhecido"}`,
      );
    }
  }

  return result;
}
