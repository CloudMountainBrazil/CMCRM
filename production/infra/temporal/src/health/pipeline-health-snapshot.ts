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
 *
 * 3. **Campo novo só produz série daí para frente** (doc 21 Fase 2). Os oito campos
 *    acrescentados aqui — os que as faixas de Empresas, Contatos e Pipeline exibem — não têm
 *    passado: a varredura guarda contadores, não o dado bruto de onde eles saíram, então não
 *    há de onde reconstruir os dias anteriores. A janela começa vazia e enche em sete dias, e
 *    é a LEITURA que precisa dizer isso em vez de desenhar uma reta a partir de hoje. Por isso
 *    eles são opcionais em `PipelineHealthMetrics`: as linhas antigas seguem válidas e sem
 *    eles, e quem lê é obrigado pelo tipo a tratar o ausente.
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
          companies_with_cnpj: string;
          companies_with_owner: string;
          companies_enriched: string;
          people_with_role: string;
          people_with_stance: string;
          people_with_email: string;
          opportunities_without_probability: string;
          weighted_forecast_value: string;
        }>`
          select
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null) as opportunities_open,
            (select coalesce(sum(value), 0) from opportunities where status = 'aberta' and deleted_at is null) as opportunities_open_value,
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null and (next_action is null or next_action = '')) as opportunities_without_next_action,
            (select coalesce(sum(value), 0) from opportunities where status = 'aberta' and deleted_at is null and (next_action is null or next_action = '')) as opportunities_without_next_action_value,
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null and coalesce(array_length(risks, 1), 0) = 1) as opportunities_with_risks_1,
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null and coalesce(array_length(risks, 1), 0) >= 2) as opportunities_with_risks_2plus,
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null and expected_close_date is null) as opportunities_without_close_date,
            (select count(*) from opportunities where status = 'aberta' and deleted_at is null and last_contact_at < now() - interval '14 days') as opportunities_stale_14d,
            (select count(*) from people) as people_total,
            (select count(*) from people where phones is null or cardinality(phones) = 0) as people_without_phone,
            (select count(*) from leads where ambiguous_matches is not null and jsonb_array_length(ambiguous_matches) > 0) as leads_ambiguous,
            (select count(*) from companies where archived_at is null) as companies_total,
            (select count(*) from companies where archived_at is null and economic_group_id is null) as companies_without_group,
            (select count(*) from companies where archived_at is null and upper(f_unaccent(coalesce(registration_status, ''))) = any(${IRREGULAR_STATUSES})) as companies_irregular,
            -- doc 21 Fase 2: os campos que as faixas de Empresas, Contatos e Pipeline exibem.
            -- O predicado de cada um espelha exatamente o que a tela contava em memória
            -- (Boolean(company.taxId) -> não nulo E não vazio; emails.length > 0 ->
            -- cardinality > 0), para a série e o valor de hoje serem o MESMO número medido de
            -- dois lugares diferentes.
            (select count(*) from companies where archived_at is null and tax_id is not null and tax_id <> '') as companies_with_cnpj,
            (select count(*) from companies where archived_at is null and owner_user_id is not null) as companies_with_owner,
            (select count(*) from companies where archived_at is null and enriched_at is not null) as companies_enriched,
            (select count(*) from people where decision_role is not null and decision_role <> '') as people_with_role,
            (select count(*) from people where stance is not null and stance <> '') as people_with_stance,
            (select count(*) from people where emails is not null and cardinality(emails) > 0) as people_with_email,
            -- Previsão ponderada e negócios sem probabilidade. A regra de fallback -
            -- probabilidade da oportunidade, senão a suggested_probability da ETAPA, senão
            -- zero - não é veredito de classificação (aqueles continuam fora daqui, ver a
            -- decisão 1 no cabeçalho): é uma fórmula sobre duas colunas do banco, a mesma que
            -- AnalyticsService.pipelineManagement aplica em memória sobre o escopo do
            -- viewer. Sem ela não existe série de previsão nenhuma, que é pior.
            (select count(*) from opportunities o
               left join stages s on s.id = o.stage_id
               where o.status = 'aberta' and o.deleted_at is null and o.probability is null and s.suggested_probability is null
            ) as opportunities_without_probability,
            (select coalesce(sum(o.value * coalesce(o.probability, s.suggested_probability, 0) / 100.0), 0) from opportunities o
               left join stages s on s.id = o.stage_id
               where o.status = 'aberta' and o.deleted_at is null
            ) as weighted_forecast_value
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
          companiesWithCnpj: Number(row.companies_with_cnpj),
          companiesWithOwner: Number(row.companies_with_owner),
          companiesEnriched: Number(row.companies_enriched),
          peopleWithRole: Number(row.people_with_role),
          peopleWithStance: Number(row.people_with_stance),
          peopleWithEmail: Number(row.people_with_email),
          opportunitiesWithoutProbability: Number(row.opportunities_without_probability),
          weightedForecastValue: Number(row.weighted_forecast_value),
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
