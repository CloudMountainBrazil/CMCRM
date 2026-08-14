import { sql, type Kysely } from "kysely";

/**
 * Fase 7 do doc 14 — deduplicação assistida de empresas/pessoas. Princípio inegociável do
 * prompt desta fase: "merge de duplicata é destrutivo — exige preview, reversibilidade e
 * audit_log. Nunca apague um registro sem conseguir recriá-lo depois."
 *
 * `entity_merges`: uma linha por merge REAL executado (nunca por candidato/preview — esses não
 * tocam o banco). `loser_snapshot` é a linha inteira do perdedor (`to_jsonb(loser_row)`),
 * capturada ANTES do delete, único jeito de recriar o registro em `undo`. `reassigned_refs` é a
 * lista de TODAS as FKs reatribuídas nesta transação (`[{table, column, ids}]`, "ids" sendo os
 * PKs das linhas filhas tocadas) — o `undo` reverte só esses ids específicos, nunca "tudo que
 * hoje aponta pro vencedor" (o vencedor pode ter ganhado referências novas depois do merge, que
 * não devem voltar ao perdedor).
 *
 * `entity_table` fica limitado a `'companies'|'people'` por check constraint — são as duas
 * únicas entidades com fluxo de merge nesta fase (DedupService).
 *
 * RLS/GRANT no mesmo padrão de `account_objections`/`ai_action_undo_log` (migration 0057).
 *
 * Auditoria DEDICADA (não o trigger genérico `audit_log_capture()`, migration 0013): a linha
 * inteira aqui inclui `loser_snapshot` (o registro completo do perdedor, potencialmente com
 * e-mail/telefone/CNPJ — dado pessoal de terceiro) e `reassigned_refs` (pode ter centenas de
 * ids, ex. uma empresa com muitas oportunidades). Duplicar isso a cada linha do `audit_log`
 * (que é imutável para `cmcrm_app` — não dá para redigir depois) repetiria exatamente o
 * problema que a migration 0040 já registrou para `ai_credentials`. A função dedicada
 * (`audit_log_capture_entity_merges()`) projeta os DOIS campos para fora do `to_jsonb` — o
 * ledger sabe que um merge aconteceu, quem fez, quando, vencedor/perdedor/tabela, mas o
 * conteúdo pesado mora só aqui, protegido pelas mesmas policies de RLS.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("entity_merges")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("entity_table", "text", (c) => c.notNull())
    .addColumn("winner_id", "uuid", (c) => c.notNull())
    .addColumn("loser_id", "uuid", (c) => c.notNull())
    .addColumn("loser_snapshot", "jsonb", (c) => c.notNull())
    .addColumn("reassigned_refs", "jsonb", (c) => c.notNull())
    .addColumn("performed_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("undone_at", "timestamptz")
    .addColumn("undone_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`alter table entity_merges add constraint entity_merges_entity_table_check check (entity_table in ('companies','people'))`.execute(
    db,
  );

  await db.schema
    .createIndex("entity_merges_org_entity_idx")
    .on("entity_merges")
    .columns(["organization_id", "entity_table", "loser_id"])
    .execute();
  await db.schema
    .createIndex("entity_merges_org_undone_idx")
    .on("entity_merges")
    .columns(["organization_id", "undone_at"])
    .execute();

  await sql`alter table entity_merges enable row level security`.execute(db);
  await sql`alter table entity_merges force row level security`.execute(db);
  await sql`create policy entity_merges_select on entity_merges for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy entity_merges_insert on entity_merges for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy entity_merges_update on entity_merges for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy entity_merges_delete on entity_merges for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on entity_merges to cmcrm_app`.execute(db);

  await sql`
    create or replace function audit_log_capture_entity_merges() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object(
          'old', case when tg_op = 'INSERT' then null
                      else (to_jsonb(old) - 'loser_snapshot' - 'reassigned_refs') end,
          'new', case when tg_op = 'DELETE' then null
                      else (to_jsonb(new) - 'loser_snapshot' - 'reassigned_refs') end),
        v_request_id,
        v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`
    create trigger entity_merges_audit
      after insert or update or delete on entity_merges
      for each row execute function audit_log_capture_entity_merges()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists entity_merges_audit on entity_merges`.execute(db);
  await sql`drop function if exists audit_log_capture_entity_merges()`.execute(db);
  await db.schema.dropTable("entity_merges").execute();
}
