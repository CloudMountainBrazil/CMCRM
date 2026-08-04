import { Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("audit_log")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    // Sem FK para organizations (achado real deste spike, não escolha estética): o
    // trigger de auditoria roda AFTER DELETE em companies, inclusive quando esse delete
    // é o próprio efeito cascata de apagar a organização-mãe. Com FK CASCADE aqui, a
    // tentativa de inserir a linha de auditoria da empresa colide com a organização que
    // está sendo apagada na mesma transação — "violates foreign key constraint
    // audit_log_organization_id_fkey", reproduzido ao testar limpeza de tenant de teste.
    // Ledger de auditoria não deveria mesmo ficar acoplado por FK ao schema operacional
    // mutável — é o padrão usual para trilhas de auditoria/compliance, que sobrevivem à
    // exclusão da entidade que descrevem.
    .addColumn("organization_id", "uuid", (c) => c.notNull())
    .addColumn("actor_user_id", "uuid")
    .addColumn("action", "text", (c) => c.notNull())
    .addColumn("entity_table", "text", (c) => c.notNull())
    .addColumn("entity_id", "uuid", (c) => c.notNull())
    .addColumn("changes", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema.createIndex("audit_log_org_created_idx").on("audit_log").columns(["organization_id", "created_at"]).execute();
  await db.schema
    .createIndex("audit_log_org_entity_idx")
    .on("audit_log")
    .columns(["organization_id", "entity_table", "entity_id"])
    .execute();

  await sql`alter table audit_log enable row level security`.execute(db);
  await sql`alter table audit_log force row level security`.execute(db);
  await sql`create policy audit_log_select on audit_log for select using (organization_id = current_org_id())`.execute(db);
  await sql`create policy audit_log_insert on audit_log for insert with check (organization_id = current_org_id())`.execute(db);
  // Sem policy de update/delete: nenhuma linha de auditoria pode ser alterada ou apagada
  // pela role de aplicação (default do RLS é negar o que não tem policy). Reforçado no
  // GRANT abaixo — nem tentaríamos, mas trilha de auditoria de negócio precisa ser
  // imutável por design, não só por convenção (doc 07 §2.19).
  await sql`grant select, insert on audit_log to cmcrm_app`.execute(db);

  // Trigger roda com o privilégio de quem disparou o DML (SECURITY INVOKER, o default) —
  // cmcrm_app já tem INSERT em audit_log, então não precisamos elevar privilégio aqui.
  await sql`
    create or replace function audit_companies_changes() returns trigger as $$
    declare
      v_org_id uuid;
      v_entity_id uuid;
      v_changes jsonb;
    begin
      if tg_op = 'DELETE' then
        v_org_id := old.organization_id;
        v_entity_id := old.id;
        v_changes := jsonb_build_object('old', to_jsonb(old));
      elsif tg_op = 'INSERT' then
        v_org_id := new.organization_id;
        v_entity_id := new.id;
        v_changes := jsonb_build_object('new', to_jsonb(new));
      else
        v_org_id := new.organization_id;
        v_entity_id := new.id;
        v_changes := jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new));
      end if;

      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (v_org_id, current_actor_user_id(), lower(tg_op), tg_table_name, v_entity_id, v_changes);

      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger companies_audit_trigger
    after insert or update or delete on companies
    for each row execute function audit_companies_changes()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists companies_audit_trigger on companies`.execute(db);
  await sql`drop function if exists audit_companies_changes()`.execute(db);
  await db.schema.dropTable("audit_log").execute();
}
