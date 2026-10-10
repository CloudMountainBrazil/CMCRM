import { Kysely, sql } from "kysely";

/**
 * Fase 4 (doc 10 §3): `activities`/`tasks`, cada um dono da própria tabela (doc 10 §2 item
 * 3). Mesmo esqueleto de RLS/trigger de `updated_at` das migrations 0004/0005
 * (`f_unaccent`/`set_updated_at` já existem, reaproveitados, não recriados).
 *
 * Nenhum fixture de `Activity` existia no protótipo (`o pacote de dados mockados do Gate E`) — a
 * aba "Atividades" da Oportunidade 360/Empresa 360 era uma timeline DERIVADA de
 * `communications`+`meetings` (ainda não reais, Fases 5/6). `activities` aqui é desenhada do
 * zero como log manual real (ligação/e-mail/reunião/nota), vinculável a empresa/oportunidade/
 * pessoa — supre a aba com dado real sem depender de módulos futuros.
 *
 * `tasks` evolui o fixture `o pacote de dados mockados do Gate E/src/fixtures/tasks.ts` (title,
 * description, assigneeUserId, priority, dueAt, status, relatedCompanyId,
 * relatedOpportunityId, origin, createdByUserId) com um campo NOVO sem precedente no
 * fixture: `person_id` — doc 10 §3 Fase 4 pede "vinculadas a empresas/oportunidades/
 * pessoas", o fixture (anterior ao módulo `people` da Fase 2) só cobria empresa/
 * oportunidade/reunião. `related_meeting_id` do fixture NÃO é migrado (módulo `meetings` só
 * existe na Fase 6 — vínculo futuro, não fabricado agora, mesmo princípio já usado para
 * "Comunicações"/"Documentos" nas abas 360 ainda vazias).
 *
 * Todas as FKs de negócio (`company_id`/`opportunity_id`/`person_id`) são nullable (uma
 * atividade/tarefa pode não estar vinculada a nada ainda) e validadas no SERVICE via o
 * módulo dono (`CompaniesService`/`OpportunitiesService`/`PeopleService` — doc 10 §2 item 3,
 * "nenhum acesso direto a tabela de outro módulo"), nunca por FK direta cross-tabela
 * consultada aqui.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- activities --------------------------------------------------------------------------
  await db.schema
    .createTable("activities")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("kind", "text", (c) => c.notNull())
    .addColumn("subject", "text", (c) => c.notNull())
    .addColumn("notes", "text")
    .addColumn("occurred_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("person_id", "uuid", (c) => c.references("people.id").onDelete("set null"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("activities_org_occurred_idx")
    .on("activities")
    .columns(["organization_id", "occurred_at"])
    .execute();
  await db.schema
    .createIndex("activities_org_opportunity_idx")
    .on("activities")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await db.schema
    .createIndex("activities_org_company_idx")
    .on("activities")
    .columns(["organization_id", "company_id"])
    .execute();
  await sql`
    create trigger activities_set_updated_at
    before update on activities
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table activities enable row level security`.execute(db);
  await sql`alter table activities force row level security`.execute(db);
  await sql`create policy activities_select on activities for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy activities_insert on activities for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy activities_update on activities for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy activities_delete on activities for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on activities to cmcrm_app`.execute(db);

  // --- tasks -------------------------------------------------------------------------------
  await db.schema
    .createTable("tasks")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("title", "text", (c) => c.notNull())
    .addColumn("description", "text")
    .addColumn("assignee_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    // 'alta' | 'media' | 'baixa' (o pacote de dados mockados do Gate E/src/fixtures/tasks.ts)
    .addColumn("priority", "text", (c) => c.notNull().defaultTo("media"))
    .addColumn("due_at", "timestamptz")
    // 'aberta' | 'em-andamento' | 'aguardando' | 'concluida' | 'cancelada'
    .addColumn("status", "text", (c) => c.notNull().defaultTo("aberta"))
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("person_id", "uuid", (c) => c.references("people.id").onDelete("set null"))
    // 'manual' | 'ia' | 'reuniao'
    .addColumn("origin", "text", (c) => c.notNull().defaultTo("manual"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("completed_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex("tasks_org_created_idx")
    .on("tasks")
    .columns(["organization_id", "created_at"])
    .execute();
  // Meu Dia (doc 10 §3): consulta real "tarefas atrasadas/de hoje do viewer" — cobre a
  // ordenação e o filtro por status + prazo sem varrer a tabela inteira.
  await db.schema
    .createIndex("tasks_org_assignee_due_idx")
    .on("tasks")
    .columns(["organization_id", "assignee_user_id", "due_at"])
    .execute();
  await db.schema
    .createIndex("tasks_org_status_idx")
    .on("tasks")
    .columns(["organization_id", "status"])
    .execute();
  await sql`
    create trigger tasks_set_updated_at
    before update on tasks
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`alter table tasks enable row level security`.execute(db);
  await sql`alter table tasks force row level security`.execute(db);
  await sql`create policy tasks_select on tasks for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy tasks_insert on tasks for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy tasks_update on tasks for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy tasks_delete on tasks for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on tasks to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("tasks").execute();
  await db.schema.dropTable("activities").execute();
}
