import { Kysely, sql } from "kysely";

/**
 * Fase 4 do plano de produção (doc 14 §2 — escopos 1 a 3, decisões D05/D06/D07).
 *
 * --- O problema que esta migration resolve -------------------------------------------------
 * Até aqui existiam DOIS enriquecimentos independentes, cada um com sua própria ideia de onde
 * o dado mora:
 *   - `cnpj-enrichment/` (BrasilAPI) grava direto em colunas de `companies` (`cnae_code`,
 *     `registration_status`, `address`, …, migration 0022) e marca `enrichment_source` =
 *     'brasilapi' + `enriched_at`. Uma única linha de proveniência para o registro INTEIRO.
 *   - `account-intelligence/` (Econodata) grava contatos em `people` com
 *     `enrichment_source` = 'econodata'. Nada de dado de EMPRESA era persistido.
 *
 * Isso torna impossível responder três perguntas que a Fase 4 exige responder:
 *   1. "de onde veio ESTE campo, e quando?" — `enriched_at` é do registro, não do campo, e um
 *      re-enriquecimento por outra fonte apagaria a origem do que a primeira trouxe;
 *   2. "este campo foi digitado por uma pessoa?" — não havia como saber, então re-enriquecer
 *      sobrescrevia trabalho manual (a regra dura do escopo 2 é justamente nunca fazer isso);
 *   3. "o que este enriquecimento mudou?" — não havia histórico nenhum.
 *
 * --- O desenho ------------------------------------------------------------------------------
 * Três peças, e uma decisão de projeto explícita sobre a fronteira entre elas:
 *
 * (a) `enrichment_runs` — o HISTÓRICO. Uma linha por execução, com o que foi pedido (fontes e
 *     buckets), o que custou (tokens estimados e cobrados de verdade pela Econodata) e o que
 *     saiu (campos escritos / preservados por edição manual). É o que sustenta
 *     "versionar cada enriquecimento" e "sinalizar dado velho".
 *
 * (b) `company_enrichment_fields` — a PROVENIÊNCIA POR CAMPO e o valor corrente de cada campo
 *     enriquecido. Uma linha por (empresa, campo): valor, fonte, **detalhe da fonte** (a
 *     Econodata devolve `origem` em cada dado — "Linkedin" para headcount, "Rankings setoriais"
 *     para faturamento — e o escopo pede explicitamente para usar isso), confiança, data em que
 *     a FONTE observou o dado (`observed_at`, o `dataDado` da Econodata, que não é a data da
 *     nossa consulta) e a execução que a trouxe.
 *
 *     `is_manual` é a regra dura do escopo 2 materializada no schema: campo com `is_manual =
 *     true` **nunca** é sobrescrito por enriquecimento. O valor que a fonte trouxe não é
 *     descartado — vai para `suggested_value`/`suggested_source`/`suggested_at`, para a tela
 *     poder dizer "você digitou X; a Econodata diz Y, em 12/08" sem tomar a decisão pelo
 *     usuário (doc 14 §1.2 princípio 3: sugere, não executa).
 *
 * (c) Colunas escalares em `companies` — **só** para o que a LISTA precisa filtrar e ordenar
 *     (escopo 4: "colunas/filtros na lista"). Filtrar por faixa de faturamento desmontando
 *     jsonb linha a linha não usa índice. Deliberadamente NÃO se replicam aqui os outros ~15
 *     campos do contrato da Econodata: eles vivem em `company_enrichment_fields`, que é onde a
 *     ficha os lê junto com a proveniência. Duas cópias do mesmo dado divergem.
 *
 * --- Cota (D07) -----------------------------------------------------------------------------
 * A Econodata cobra em tokens por campo/item ENTREGUE, e o saldo é da conta inteira. Verificado
 * ao vivo em 12/08/2026 contra a API real: `GET /v4/account/balance` devolve `saldoTokens`, e o
 * header `X-Estimate-Only: true` faz qualquer endpoint devolver `{tokensEstimados}` **sem
 * debitar e sem entregar dado**. Por isso o teto por organização é aplicável de verdade, e não
 * um contador otimista depois do fato: estima-se antes, compara-se com o que resta do teto do
 * mês e só então se confirma a chamada paga. O consumo real volta no header `X-Tokens-Charged`
 * de cada resposta e é o que se acumula.
 *
 * O teto nasce em `ENRICHMENT_DEFAULT_MONTHLY_TOKEN_CAP` (50.000) em vez de ilimitado: é uma
 * cota de gasto externo, e o default seguro é o que limita. `null` = sem teto, escolha explícita
 * do admin.
 *
 * --- Pessoas (escopos 5, 6 e 7) --------------------------------------------------------------
 * `people` ganha os campos que a API já devolvia e a tela descartava, mais os campos novos
 * decididos em D11/D13, mais `reports_to_person_id` (self-FK) para a aba Hierarquia.
 *
 * ⚠ `birth_date` é dado pessoal sensível e entra no catálogo de retenção da Fase 1 — a
 * anonimização de `people` (`PrivacyService.anonymizePerson`) passa a limpá-lo, junto com os
 * demais campos pessoais novos (foto, LinkedIn, dados do assistente).
 *
 * ⚠ A FK `reports_to_person_id` referencia `people.id` **sem** compor `organization_id`, igual
 * a `companies.economic_group_id`. O check de integridade referencial do Postgres roda como dono
 * da tabela, SEM RLS — então a FK sozinha aceitaria uma pessoa de outro tenant. A guarda real é
 * de aplicação (`PeopleService.assertPersonInTenant`), mesmo padrão já usado em
 * `CompaniesService.assertEconomicGroupInTenant`. O ciclo (A→B→A) também é guarda de aplicação,
 * por CTE recursiva: um `check` de tabela não enxerga outras linhas.
 */

/** Teto mensal de tokens Econodata por organização — default deliberadamente finito (D07). */
const DEFAULT_MONTHLY_TOKEN_CAP = 50_000;

/**
 * Postura do contato (D11), campo NOVO que convive com `influence` e `decision_role`.
 *
 * ⚠ **Colisão evitada de propósito** (§4.2 do doc 14): `decision_role` já tem o valor
 * `patrocinador`, que em inglês é exatamente "sponsor" — o termo que o escopo sugeria para a
 * postura. São coisas diferentes: `decision_role` é o PAPEL da pessoa na decisão (quem assina,
 * quem avalia, quem usa); `stance` é a ATITUDE dela em relação a nós (a favor, contra). Usar
 * "patrocinador"/"sponsor" nos dois lados deixaria a ficha ilegível. Duas providências:
 *   1. nenhum slug de postura é "patrocinador"/"sponsor" — a escala vai de `promotor` a
 *      `opositor`;
 *   2. o rótulo de `decision_role.patrocinador` passa a ser "Patrocinador orçamentário"
 *      (`apps/web/src/pages/people/format.ts`), que é o que ele sempre significou.
 */
const CONTACT_STANCES: readonly (readonly [string, string])[] = [
  ["promotor", "Promotor"],
  ["favoravel", "Favorável"],
  ["neutro", "Neutro"],
  ["cetico", "Cético"],
  ["opositor", "Opositor"],
  ["desconhecido", "Desconhecido"],
];

/**
 * Influência unificada (§4.2 do doc 14). Havia duas grafias em produção: `people.influence` usa
 * `alta/media/baixa` (feminino, concorda com "influência") e o `AccountIntelligencePanel` usa
 * `alto/medio/baixo`. Vence a de `people`, porque é a que está PERSISTIDA em coluna de banco —
 * a outra vive apenas na saída JSON de um agente de IA, que esta fase passa a normalizar na
 * leitura. Nenhum dado precisa ser reescrito.
 */
const CONTACT_INFLUENCES: readonly (readonly [string, string])[] = [
  ["alta", "Alta"],
  ["media", "Média"],
  ["baixa", "Baixa"],
];

export async function up(db: Kysely<unknown>): Promise<void> {
  // ---------------------------------------------------------------------------------------
  // (a) Histórico de execuções
  // ---------------------------------------------------------------------------------------
  await db.schema
    .createTable("enrichment_runs")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    // 'em_execucao' | 'concluido' | 'parcial' | 'falha' | 'bloqueado_cota'
    // 'parcial' é real e frequente: a BrasilAPI responde e a Econodata falha (ou vice-versa).
    // Registrar isso como sucesso esconderia meia falha; como falha, esconderia meio dado.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("em_execucao"))
    // 'manual' | 'agendado' | 'criacao'
    .addColumn("trigger_type", "text", (c) => c.notNull())
    .addColumn("sources", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    // Buckets Econodata efetivamente pedidos nesta execução (escopo 1: "sob demanda").
    .addColumn("buckets", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    // Estimativa obtida com `X-Estimate-Only: true` ANTES da chamada paga. Null quando a
    // execução nem chegou a estimar (ex.: organização sem credencial Econodata).
    .addColumn("estimated_tokens", "integer")
    // Consumo real, lido do header `X-Tokens-Charged` de cada resposta da Econodata.
    .addColumn("tokens_charged", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("fields_written", "integer", (c) => c.notNull().defaultTo(0))
    // Quantos campos a fonte trouxe e NÃO foram gravados por já terem edição manual. É a
    // métrica que prova a regra dura do escopo 2 na tela, não só no teste.
    .addColumn("fields_skipped_manual", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("error_message", "text")
    .addColumn("requested_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("started_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("finished_at", "timestamptz")
    .execute();

  await db.schema
    .createIndex("enrichment_runs_company_idx")
    .on("enrichment_runs")
    .columns(["organization_id", "company_id", "started_at desc"])
    .execute();

  await sql`alter table enrichment_runs enable row level security`.execute(db);
  await sql`alter table enrichment_runs force row level security`.execute(db);
  await sql`create policy enrichment_runs_select on enrichment_runs for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy enrichment_runs_insert on enrichment_runs for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy enrichment_runs_update on enrichment_runs for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on enrichment_runs to cmcrm_app`.execute(db);

  /**
   * ⚠ Deliberadamente **sem** policy de scheduler. A varredura agendada do escopo 3 segue o
   * padrão já provado por `runSlaSweep`/`retention-sweep` (`tenant-context.ts`): `withScheduler()`
   * serve **apenas** para enumerar `organizations.id`, e todo acesso a dado de negócio acontece
   * depois disso dentro de `withTenant()`, uma organização por vez — que passa por estas mesmas
   * policies de `current_org_id()`. Abrir um `using (true)` aqui seria criar a primitiva
   * cross-tenant que a Fase 3 acabou de remover da migration 0049, sem nenhum ganho.
   */

  // ---------------------------------------------------------------------------------------
  // (b) Proveniência por campo
  // ---------------------------------------------------------------------------------------
  await db.schema
    .createTable("company_enrichment_fields")
    /**
     * A chave natural desta tabela é (organização, empresa, campo) — mas ela ganha `id`
     * próprio mesmo assim, por um motivo concreto: `audit_log_capture()` (migration 0013) faz
     * `coalesce(new.id, old.id)` para preencher `audit_log.entity_id`. Uma tabela sem `id`
     * exige uma função de auditoria dedicada (foi o que `company_people` teve de fazer). Um
     * uuid a mais é mais barato que uma quinta variante da função de auditoria.
     */
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) =>
      c.notNull().references("companies.id").onDelete("cascade"),
    )
    // Chave estável do campo no vocabulário do CRM (ex. 'headcount', 'annualRevenue',
    // 'cnaeCode'), NÃO o path da fonte — para duas fontes poderem disputar o mesmo campo.
    .addColumn("field_key", "text", (c) => c.notNull())
    // jsonb (e não text) porque o valor pode ser escalar, objeto (endereço) ou lista (sócios).
    .addColumn("value", "jsonb")
    // 'brasilapi' | 'econodata' | 'manual'
    .addColumn("source", "text")
    // O `origem` que a própria Econodata devolve por dado ("Linkedin", "Rankings setoriais",
    // "Presumido"). É o que permite a ficha dizer de ONDE dentro da fonte o número veio.
    .addColumn("source_detail", "text")
    // 'alta' | 'media' | 'baixa'. Derivada: `origem: "Presumido"` (estimativa) vira 'baixa';
    // faixa sem valor pontual vira 'media'; valor pontual de fonte identificada vira 'alta'.
    .addColumn("confidence", "text")
    // Quando a FONTE observou o dado (`dataDado` da Econodata). Diferente de `updated_at`, que
    // é quando NÓS consultamos — a distinção é o que permite "sinalizar dado velho" de verdade.
    .addColumn("observed_at", "timestamptz")
    .addColumn("enrichment_run_id", "uuid", (c) =>
      c.references("enrichment_runs.id").onDelete("set null"),
    )
    // Regra dura do escopo 2. Uma vez true, enriquecimento nenhum sobrescreve `value`.
    .addColumn("is_manual", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("suggested_value", "jsonb")
    .addColumn("suggested_source", "text")
    .addColumn("suggested_at", "timestamptz")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("company_enrichment_fields_company_field_key", [
      "organization_id",
      "company_id",
      "field_key",
    ])
    .execute();

  await db.schema
    .createIndex("company_enrichment_fields_company_idx")
    .on("company_enrichment_fields")
    .columns(["organization_id", "company_id"])
    .execute();

  await sql`
    create trigger company_enrichment_fields_set_updated_at
      before update on company_enrichment_fields
      for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table company_enrichment_fields enable row level security`.execute(db);
  await sql`alter table company_enrichment_fields force row level security`.execute(db);
  await sql`create policy company_enrichment_fields_select on company_enrichment_fields for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy company_enrichment_fields_insert on company_enrichment_fields for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy company_enrichment_fields_update on company_enrichment_fields for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy company_enrichment_fields_delete on company_enrichment_fields for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on company_enrichment_fields to cmcrm_app`.execute(
    db,
  );

  /**
   * Auditoria: quem marcou um campo como editado à mão, e quando, é exatamente o tipo de
   * decisão que precisa sobreviver a uma discussão depois ("o sistema apagou meu dado").
   * Trigger genérico serve — não há segredo nesta tabela.
   */
  await sql`
    create trigger company_enrichment_fields_audit
      after insert or update or delete on company_enrichment_fields
      for each row execute function audit_log_capture()
  `.execute(db);

  // ---------------------------------------------------------------------------------------
  // (c) Colunas escalares em `companies` — só o que a lista filtra/ordena
  // ---------------------------------------------------------------------------------------
  await db.schema
    .alterTable("companies")
    // Faturamento anual em reais. A Econodata guarda FAIXA a nível de CNPJ; `valor` é o ponto
    // médio quando não há valor pontual. Guardamos os três para a tela poder ser honesta
    // ("R$ 30M–50M", não "R$ 40.000.001").
    .addColumn("annual_revenue", "numeric(16, 2)")
    .addColumn("annual_revenue_min", "numeric(16, 2)")
    .addColumn("annual_revenue_max", "numeric(16, 2)")
    .addColumn("headcount", "integer")
    .addColumn("headcount_min", "integer")
    .addColumn("headcount_max", "integer")
    // `perfilNegocio.porte` (INDIVIDUAL/MICRO/PEQUENO/MEDIO/GRANDE) — NÃO é o mesmo que
    // `company_size`, que veio da BrasilAPI e é o enquadramento da Receita (ME/EPP/DEMAIS).
    // Duas classificações diferentes de fontes diferentes; fundir seria perder as duas.
    .addColumn("business_size", "text")
    // Todas as fontes que já contribuíram com algum campo desta empresa. `enrichment_source`
    // (singular, migration 0022) continua existindo e passa a significar "a última fonte que
    // escreveu", preservado para não quebrar quem já lê.
    .addColumn("enrichment_sources", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    .addColumn("last_enrichment_run_id", "uuid")
    .execute();

  await db.schema
    .createIndex("companies_enrichment_filters_idx")
    .on("companies")
    .columns(["organization_id", "registration_status", "business_size"])
    .execute();

  // ---------------------------------------------------------------------------------------
  // Cota de enriquecimento por organização (D07)
  // ---------------------------------------------------------------------------------------
  await db.schema
    .alterTable("organizations")
    // null = sem teto (escolha explícita). Default finito: é gasto externo real.
    .addColumn("enrichment_monthly_token_cap", "integer", (c) =>
      c.defaultTo(DEFAULT_MONTHLY_TOKEN_CAP),
    )
    .addColumn("enrichment_current_month_tokens", "integer", (c) => c.notNull().defaultTo(0))
    // Primeiro dia do mês a que o acumulado se refere. Vira o mês corrente na primeira
    // execução do mês seguinte — sem job de virada, que seria mais uma coisa para falhar.
    .addColumn("enrichment_usage_month", "date")
    // Re-enriquecimento agendado (escopo 3). 0 = desligado — nasce desligado de propósito:
    // ligar sozinho gastaria a cota do cliente sem ele pedir (D07 é explícito em "NÃO
    // automático na criação").
    .addColumn("enrichment_refresh_days", "integer", (c) => c.notNull().defaultTo(0))
    .execute();

  /**
   * Backfill do teto para as organizações que já existem. Sem isto elas ficariam com `null`
   * (= sem teto), que é MAIS permissivo que o default — exatamente a armadilha registrada na
   * Fase 3 (migration 0046): o valor semeado nunca pode afrouxar o que valeria antes. Aqui
   * "antes" era "não havia enriquecimento pago nenhum", então o teto finito é o conservador.
   */
  await sql`update organizations set enrichment_monthly_token_cap = ${DEFAULT_MONTHLY_TOKEN_CAP} where enrichment_monthly_token_cap is null`.execute(
    db,
  );

  // ---------------------------------------------------------------------------------------
  // Pessoas: campos novos (escopos 5, 6, 7)
  // ---------------------------------------------------------------------------------------
  await db.schema
    .alterTable("people")
    // ⚠ LGPD — entra no catálogo de retenção e na anonimização da Fase 1.
    .addColumn("birth_date", "date")
    .addColumn("joined_company_at", "date")
    .addColumn("linkedin_url", "text")
    .addColumn("photo_url", "text")
    .addColumn("language", "text")
    .addColumn("timezone", "text")
    // 'email' | 'telefone' | 'whatsapp' | 'linkedin' | 'presencial'
    .addColumn("preferred_channel", "text")
    .addColumn("notes", "text")
    .addColumn("assistant_name", "text")
    .addColumn("assistant_phone", "text")
    .addColumn("assistant_email", "text")
    // Postura (D11) — taxonomia `contact_stance`, não enum cravado.
    .addColumn("stance", "text")
    // `nivelDecisao` da Econodata (C-LEVEL, DIREÇÃO, GERÊNCIA, …). Guardado cru porque é
    // vocabulário DELA: normalizar para os nossos 3 níveis de influência perderia o dado e
    // seria um palpite. É o insumo da sugestão automática de hierarquia (escopo 7).
    .addColumn("decision_level", "text")
    // Self-FK da aba Hierarquia. Ver a nota no cabeçalho: a FK NÃO garante mesmo tenant nem
    // ausência de ciclo — as duas guardas são de aplicação.
    .addColumn("reports_to_person_id", "uuid", (c) =>
      c.references("people.id").onDelete("set null"),
    )
    // Data em que a fonte observou os dados desta pessoa (`dataDado`), para a ficha poder
    // dizer "cargo segundo a Econodata em 12/06/2025" em vez de fingir que é de hoje.
    .addColumn("enrichment_observed_at", "timestamptz")
    .execute();

  await db.schema
    .createIndex("people_reports_to_idx")
    .on("people")
    .columns(["organization_id", "reports_to_person_id"])
    .execute();

  /**
   * Guarda mínima de banco contra o ciclo mais barato de todos (A→A). O ciclo longo (A→B→A)
   * exige olhar outras linhas e por isso é guarda de aplicação — mas o auto-vínculo é
   * detectável numa linha só, e um `check` aqui custa nada e fecha a porta para qualquer
   * caminho de escrita futuro que esqueça a validação.
   */
  await sql`alter table people add constraint people_reports_to_not_self check (reports_to_person_id is null or reports_to_person_id <> id)`.execute(
    db,
  );

  // ---------------------------------------------------------------------------------------
  // Taxonomias novas (ajuste 2 vindo do passo 6 da Fase 3)
  // ---------------------------------------------------------------------------------------
  const seeded: Record<string, readonly (readonly [string, string])[]> = {
    contact_stance: CONTACT_STANCES,
    contact_influence: CONTACT_INFLUENCES,
  };

  for (const [kind, terms] of Object.entries(seeded)) {
    for (const [index, [slug, label]] of terms.entries()) {
      await sql`
        insert into taxonomy_terms (organization_id, kind, slug, label, sort_order, is_system)
        select o.id, ${kind}, ${slug}, ${label}, ${index}, true
        from organizations o
        on conflict (organization_id, kind, slug) do nothing
      `.execute(db);
    }
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`delete from taxonomy_terms where kind in ('contact_stance', 'contact_influence')`.execute(
    db,
  );

  await sql`alter table people drop constraint if exists people_reports_to_not_self`.execute(db);
  await db.schema.dropIndex("people_reports_to_idx").execute();
  for (const column of [
    "birth_date",
    "joined_company_at",
    "linkedin_url",
    "photo_url",
    "language",
    "timezone",
    "preferred_channel",
    "notes",
    "assistant_name",
    "assistant_phone",
    "assistant_email",
    "stance",
    "decision_level",
    "reports_to_person_id",
    "enrichment_observed_at",
  ]) {
    await db.schema.alterTable("people").dropColumn(column).execute();
  }

  for (const column of [
    "enrichment_monthly_token_cap",
    "enrichment_current_month_tokens",
    "enrichment_usage_month",
    "enrichment_refresh_days",
  ]) {
    await db.schema.alterTable("organizations").dropColumn(column).execute();
  }

  await db.schema.dropIndex("companies_enrichment_filters_idx").execute();
  for (const column of [
    "annual_revenue",
    "annual_revenue_min",
    "annual_revenue_max",
    "headcount",
    "headcount_min",
    "headcount_max",
    "business_size",
    "enrichment_sources",
    "last_enrichment_run_id",
  ]) {
    await db.schema.alterTable("companies").dropColumn(column).execute();
  }

  await sql`drop trigger if exists company_enrichment_fields_audit on company_enrichment_fields`.execute(
    db,
  );
  await db.schema.dropTable("company_enrichment_fields").execute();
  await db.schema.dropTable("enrichment_runs").execute();
}
