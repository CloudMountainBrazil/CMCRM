import { Kysely, sql } from "kysely";

/**
 * F2 do programa CMCRM (aba "Stakeholders" da Oportunidade 360, doc 10 §3). Tabela NOVA de
 * vínculo pessoa↔oportunidade — deliberadamente distinta de `company_people` (migration 0004):
 * `company_people` marca que uma pessoa trabalha numa empresa; `opportunity_stakeholders` marca
 * o PAPEL dela especificamente NESTE negócio. A mesma pessoa pode ser "patrocinador orçamentário,
 * influência alta, a favor" numa oportunidade e "usuário, influência baixa, neutro" noutra da
 * mesma empresa — por isso um registro próprio por oportunidade, nunca um campo reaproveitado de
 * `company_people`/`people`.
 *
 * Achado real (confirmado antes de desenhar esta migration, ver prompt da F2): `people` já tem
 * `influence`/`decision_role`/`stance`/`reports_to_person_id` a nível de EMPRESA (migrations
 * 0004 e 0050, D11). `PeopleService.listCompanyIdsWithDecisionMaker` já lê `people.decision_role`
 * para o KPI "Cobertura de stakeholders" de Meu Dia — 100% a nível de empresa. Esta tabela não
 * migra nem é lida por aquele KPI (decisão de escopo do dono, fora desta fase); os dados de
 * `people` só entram aqui como SUGESTÃO inicial (copiada, nunca referenciada por FK) quando o
 * vendedor confirma um candidato.
 *
 * `influence`/`stance`: em vez de inventar um enum próprio (o protótipo usa um enum `stance` de
 * 4 valores, divergente do `contact_stance` real de produção, que tem 6 — D11/doc 14 §4.2),
 * reaproveita-se a MESMA taxonomia org-customizável (`taxonomy_terms`, kind `contact_stance`/
 * `contact_influence`) já usada por `people` — não duplica vocabulário, e admin que já
 * personalizou os termos da empresa os vê aqui também. Validado em `StakeholdersService`, mesmo
 * padrão de `PeopleService.assertTaxonomyTerm`.
 *
 * `role`/`interest`: `role` reaproveita o enum fixo `PERSON_DECISION_ROLES` (não é taxonomia —
 * mesma escolha já feita para `people.decision_role`). `interest` é conceito NOVO (não existe em
 * `people`, é específico de "quanto esta pessoa se interessa por ESTE negócio") — enum fixo
 * `alto`/`medio`/`baixo` (espelha o protótipo), não taxonomia: é mais estreito, específico de
 * oportunidade, e não há precedente de personalização por organização para justificar o custo.
 *
 * `reports_to_person_id`: mesmo padrão de `people.reports_to_person_id` (self-referência sem
 * compor `organization_id` na FK — a FK aponta para `people.id`, não para outra linha desta
 * tabela, porque a hierarquia é sobre PESSOAS, poderia incluir alguém ainda candidato; guarda de
 * mesmo tenant e de "está confirmado nesta oportunidade" fica em `StakeholdersService`, igual à
 * nota de `0050_enrichment_orchestrator.ts`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("opportunity_stakeholders")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("person_id", "uuid", (c) => c.notNull().references("people.id").onDelete("cascade"))
    .addColumn("role", "text")
    .addColumn("influence", "text")
    .addColumn("interest", "text")
    .addColumn("stance", "text")
    .addColumn("reports_to_person_id", "uuid", (c) =>
      c.references("people.id").onDelete("set null"),
    )
    .addColumn("confirmed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  // Confirmar o mesmo candidato duas vezes na mesma oportunidade é erro de uso (duplo clique,
  // corrida de requisição) — unicidade a nível de banco, não só checagem de aplicação.
  await db.schema
    .createIndex("opportunity_stakeholders_unique_person_idx")
    .on("opportunity_stakeholders")
    .columns(["opportunity_id", "person_id"])
    .unique()
    .execute();
  await db.schema
    .createIndex("opportunity_stakeholders_org_idx")
    .on("opportunity_stakeholders")
    .columns(["organization_id"])
    .execute();
  await db.schema
    .createIndex("opportunity_stakeholders_opportunity_idx")
    .on("opportunity_stakeholders")
    .columns(["opportunity_id"])
    .execute();

  await sql`
    alter table opportunity_stakeholders
    add constraint opportunity_stakeholders_reports_to_not_self
    check (reports_to_person_id is null or reports_to_person_id <> person_id)
  `.execute(db);

  await sql`
    create trigger opportunity_stakeholders_set_updated_at
    before update on opportunity_stakeholders
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table opportunity_stakeholders enable row level security`.execute(db);
  await sql`alter table opportunity_stakeholders force row level security`.execute(db);
  await sql`
    create policy opportunity_stakeholders_select on opportunity_stakeholders for select
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_stakeholders_insert on opportunity_stakeholders for insert
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_stakeholders_update on opportunity_stakeholders for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`
    create policy opportunity_stakeholders_delete on opportunity_stakeholders for delete
    using (organization_id = current_org_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on opportunity_stakeholders to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("opportunity_stakeholders").execute();
}
