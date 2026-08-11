import { Kysely, sql } from "kysely";

/**
 * Fase 11 (doc 10 §3): Analytics & Audit. `audit_log` é a primeira tabela de ledger
 * imutável de auditoria GERAL (distinta de `ai_runs`, que é a trilha de execução de agente
 * da Fase 10) — porta para produção o padrão provado no Gate E, Spike 2 (ADR 0002 §3.6),
 * com uma diferença real desta fase: em produção existe a distinção `tenantContext.userId`
 * (sub do Keycloak) vs `users.id` (Postgres), que o Spike 2 não tinha — por isso o ator é
 * resolvido e propagado via uma GUC nova (`app.current_actor_user_id`, setada em
 * `packages/db/src/tenant-context.ts` a partir de `TenantContext.actorUserId`), nunca a GUC
 * `app.current_user_id` já existente (essa carrega o sub do Keycloak, não `users.id` —
 * usá-la aqui gravaria um valor que nunca bate com a FK `users.id`).
 *
 * `organization_id` SEM foreign key para `organizations` (ADR 0002 §3.6): o ledger de
 * auditoria não deve depender do ciclo de vida da entidade operacional — um
 * `ON DELETE CASCADE` em cascata causaria erro de FK ao apagar um tenant de teste (já
 * reproduzido e documentado no ADR). RLS força `organization_id = current_org_id()` para
 * select/insert; sem política de update/delete (nega por omissão) + GRANT só de
 * select/insert para `cmcrm_app` — garantia de imutabilidade em duas camadas.
 *
 * Trigger genérico (`audit_log_capture()`) anexado a toda tabela de negócio com coluna
 * `id` própria. `company_people` (vínculo N:N, migration 0004) NÃO tem coluna `id` — achado
 * real desta fase: a função genérica (`coalesce(new.id, old.id)`) falharia com "record new
 * has no field id". Resolvido com uma segunda função (`audit_log_capture_company_people()`)
 * que usa `person_id` como `entity_id` (mantém a linha rastreável sem inventar uma coluna
 * nova na tabela de vínculo).
 *
 * `teams`/`users`: só `AFTER UPDATE OR DELETE`, nunca `AFTER INSERT` — achado real (migration
 * 0003): o pool `cmcrm_bootstrap` (usado por `OrganizationsService.bootstrap()` para criar
 * organização/admin/equipe sem `organization_id` de contexto ainda) só tem GRANT de INSERT
 * nessas 3 tabelas, sem GRANT em `audit_log` — um trigger `AFTER INSERT` faria a transação de
 * bootstrap inteira falhar com "permission denied for table audit_log". `organizations` não
 * recebe trigger nenhum (mesmo motivo, e criação de organização é rara/única por tenant).
 * `pipelines`/`stages` (seed administrativo raro) e `sla_events`/`ai_runs`/
 * `opportunity_stage_history`/`approval` internals (já são elas mesmas trilhas imutáveis)
 * ficam fora de escopo — mesma decisão registrada no prompt desta fase.
 */
const GENERIC_AUDIT_TABLES = [
  "companies",
  "people",
  "leads",
  "opportunities",
  "tasks",
  "activities",
  "communications",
  "meetings",
  "documents",
  "products",
  "proposals",
  "proposal_items",
  "approvals",
  "approval_items",
] as const;

const UPDATE_DELETE_ONLY_AUDIT_TABLES = ["teams", "users"] as const;

function auditTriggerName(table: string): string {
  return `audit_${table}`;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("audit_log")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) => c.notNull())
    .addColumn("actor_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("action", "text", (c) => c.notNull())
    .addColumn("entity_table", "text", (c) => c.notNull())
    .addColumn("entity_id", "uuid", (c) => c.notNull())
    .addColumn("changes", "jsonb", (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await sql`create index audit_log_org_created_idx on audit_log (organization_id, created_at desc)`.execute(
    db,
  );

  await sql`alter table audit_log enable row level security`.execute(db);
  await sql`alter table audit_log force row level security`.execute(db);
  await sql`create policy audit_log_select on audit_log for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy audit_log_insert on audit_log for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Sem policy de update/delete — nega por omissão (RLS forçado já impede toda escrita não
  // coberta por uma policy permissiva). Combinado ao GRANT abaixo (nunca update/delete), é a
  // garantia real de imutabilidade do ledger.
  await sql`grant select, insert on audit_log to cmcrm_app`.execute(db);

  // --- função genérica (tabelas com coluna `id` própria) ----------------------------------
  await sql`
    create or replace function audit_log_capture() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.id, old.id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  // --- variante para `company_people` (sem coluna `id`, PK composta company_id+person_id) ---
  await sql`
    create or replace function audit_log_capture_company_people() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes)
      values (
        v_org_id,
        v_actor,
        lower(tg_op),
        tg_table_name,
        coalesce(new.person_id, old.person_id),
        jsonb_build_object('old', case when tg_op = 'INSERT' then null else to_jsonb(old) end,
                            'new', case when tg_op = 'DELETE' then null else to_jsonb(new) end)
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  for (const table of GENERIC_AUDIT_TABLES) {
    await sql`
      create trigger ${sql.raw(auditTriggerName(table))} after insert or update or delete on ${sql.raw(table)}
      for each row execute function audit_log_capture()
    `.execute(db);
  }

  await sql`
    create trigger audit_company_people after insert or update or delete on company_people
    for each row execute function audit_log_capture_company_people()
  `.execute(db);

  for (const table of UPDATE_DELETE_ONLY_AUDIT_TABLES) {
    await sql`
      create trigger ${sql.raw(auditTriggerName(table))} after update or delete on ${sql.raw(table)}
      for each row execute function audit_log_capture()
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of UPDATE_DELETE_ONLY_AUDIT_TABLES) {
    await sql`drop trigger if exists ${sql.raw(auditTriggerName(table))} on ${sql.raw(table)}`.execute(
      db,
    );
  }
  await sql`drop trigger if exists audit_company_people on company_people`.execute(db);
  for (const table of GENERIC_AUDIT_TABLES) {
    await sql`drop trigger if exists ${sql.raw(auditTriggerName(table))} on ${sql.raw(table)}`.execute(
      db,
    );
  }

  await sql`drop function if exists audit_log_capture_company_people()`.execute(db);
  await sql`drop function if exists audit_log_capture()`.execute(db);

  await db.schema.dropTable("audit_log").execute();
}
