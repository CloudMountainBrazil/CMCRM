import { Kysely, sql } from "kysely";

/**
 * Obra do roadmap, Fase 2, item C4 (decisão do dono C4-6, 29/10/2026 — AskUserQuestion da
 * abertura da Fase 2): "conta sem análise: rótulo 'sem estimativa' (nunca zero), filtro E
 * ordenação, sempre ao fim da ordenação".
 *
 * **O problema real**: SOW (`sowEstimate`) e poder de compra (`purchasingPower`) só existem
 * hoje DENTRO do jsonb `account_intelligence_snapshots.sections` (migration 0054, uma linha
 * por empresa, sempre sobrescrita). Postgres não ordena/filtra um campo de dentro de um JSON
 * com a mesma eficiência de uma coluna — e a lista de empresas (`CompaniesService.list`)
 * precisa fazer exatamente isso: ordenar por SOW asc/desc e filtrar por faixa ou por "sem
 * estimativa", comparável entre contas.
 *
 * --- `sow_percent` ---------------------------------------------------------------------------
 * Materializa `sections->sowEstimate->percent`, numeric(5,2), NULLABLE. `NULL` é o estado
 * "sem estimativa" — cobre DOIS casos que colapsam no mesmo rótulo na tela: (a) a empresa nunca
 * teve nenhuma análise gerada (não há linha nenhuma — trivial, resolvido pelo `LEFT JOIN` no
 * serviço, não por esta coluna); (b) a empresa TEM uma análise, mas o próprio agente
 * (`inteligencia-conta`, `submit_account_analysis`) a gerou com o sentinela "sem base real":
 * o prompt do agente instrui explicitamente "sem base, zeros [nos quatro campos numéricos] e o
 * porquê no rationale" (`infra/temporal/src/ai/agent-runtime.ts`, systemPrompt do agente,
 * ~linha 149). Por isso o backfill abaixo (e a mesma regra espelhada em
 * `AccountIntelligenceService.consolidateRun`) só materializa um `sow_percent` real quando NÃO
 * os quatro campos (`percent`, `potentialAnnual`, `currentAnnual`, `gap`) são simultaneamente
 * zero — um SOW real de 0% só zera `percent`; os quatro juntos só acontecem no sentinela do
 * próprio contrato do agente. Limite conhecido e aceito (documentado em
 * `/tmp/obra-f2/C4-analise.md`): essa ambiguidade já está no schema do AGENTE, não é algo que
 * uma coluna resolva sem mudar a tool.
 *
 * --- `purchasing_power_level` ----------------------------------------------------------------
 * Materializa `sections->purchasingPower->level` ('alto'|'medio'|'baixo'), text, NULLABLE.
 * Diferente de `sow_percent`: o schema do agente para `purchasingPower.level` é uma
 * classificação OBRIGATÓRIA e categórica, sem sentinela de "sem dado" equivalente aos quatro
 * zeros do SOW (o único campo do contrato com um valor explícito de ausência é
 * `conversation.sentiment` = `'sem_dado'`, que `purchasingPower` não tem). Por isso
 * `purchasing_power_level` só fica `NULL` quando a empresa não tem NENHUMA análise — nunca
 * por inferência sobre texto livre de `rationale`/`basedOn`, que seria menos confiável que o
 * próprio enum do schema.
 *
 * --- Por que coluna, e não índice de expressão jsonb ------------------------------------------
 * Um índice de expressão (`CREATE INDEX ... ON (sections->'sowEstimate'->>'percent')`) ainda
 * devolveria "0" para o sentinela "sem base" — o problema não é performance de leitura, é que o
 * JSON não distingue "zero real" de "zero por falta de base" sem a MESMA lógica de negócio que
 * esta migration já aplica no backfill. A coluna materializada é o lugar certo para essa
 * tradução acontecer uma vez, não a cada SELECT.
 *
 * --- Escrita no MESMO ponto, sem trigger -------------------------------------------------------
 * `AccountIntelligenceService.consolidateRun()` (único escritor da tabela fora desta migration)
 * passa a gravar as duas colunas no MESMO `INSERT ... ON CONFLICT ... DO UPDATE`, dentro da
 * MESMA transação `withTenant()` que já grava `sections` — nenhum trigger, nenhum job
 * separado, mesma disciplina já registrada no cabeçalho da migration 0054.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("account_intelligence_snapshots")
    .addColumn("sow_percent", sql`numeric(5,2)`)
    .addColumn("purchasing_power_level", "text")
    .execute();

  await sql`
    alter table account_intelligence_snapshots
      add constraint account_intelligence_snapshots_sow_percent_ck
      check (sow_percent is null or (sow_percent >= 0 and sow_percent <= 100))
  `.execute(db);

  await sql`
    alter table account_intelligence_snapshots
      add constraint account_intelligence_snapshots_purchasing_power_level_ck
      check (purchasing_power_level is null or purchasing_power_level in ('alto', 'medio', 'baixo'))
  `.execute(db);

  // Backfill: mesma regra descrita acima, aplicada às linhas que já existem. `sections` é
  // `jsonb not null` desde a 0054, mas `sowEstimate`/`purchasingPower` podem faltar em linhas
  // geradas ANTES da Fase 2 do doc 14 ter tornado os dois campos obrigatórios no schema do
  // agente (comentário em `agent-runtime.ts`: "até esta fase sowEstimate/purchasingPower/
  // influenceMap são opcionais") — os operadores jsonb `->`/`->>'` devolvem `NULL` para chave
  // ausente, nunca erro, então o `CASE` abaixo cobre os dois formatos sem falhar.
  await sql`
    update account_intelligence_snapshots
    set
      sow_percent = case
        when (sections -> 'sowEstimate') is null then null
        when
          coalesce((sections -> 'sowEstimate' ->> 'percent')::numeric, 0) = 0
          and coalesce((sections -> 'sowEstimate' ->> 'potentialAnnual')::numeric, 0) = 0
          and coalesce((sections -> 'sowEstimate' ->> 'currentAnnual')::numeric, 0) = 0
          and coalesce((sections -> 'sowEstimate' ->> 'gap')::numeric, 0) = 0
        then null
        else (sections -> 'sowEstimate' ->> 'percent')::numeric
      end,
      purchasing_power_level = sections -> 'purchasingPower' ->> 'level'
  `.execute(db);

  await sql`create index account_intelligence_snapshots_org_sow_idx on account_intelligence_snapshots (organization_id, sow_percent)`.execute(
    db,
  );
  await sql`create index account_intelligence_snapshots_org_purchasing_power_idx on account_intelligence_snapshots (organization_id, purchasing_power_level)`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex("account_intelligence_snapshots_org_purchasing_power_idx").execute();
  await db.schema.dropIndex("account_intelligence_snapshots_org_sow_idx").execute();
  await db.schema
    .alterTable("account_intelligence_snapshots")
    .dropConstraint("account_intelligence_snapshots_purchasing_power_level_ck")
    .execute();
  await db.schema
    .alterTable("account_intelligence_snapshots")
    .dropConstraint("account_intelligence_snapshots_sow_percent_ck")
    .execute();
  await db.schema
    .alterTable("account_intelligence_snapshots")
    .dropColumn("purchasing_power_level")
    .dropColumn("sow_percent")
    .execute();
}
