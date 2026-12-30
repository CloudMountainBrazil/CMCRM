import { sql, type Kysely } from "kysely";

/**
 * Limite de chamadas de IA por execução (decisão do DIRETOR, 26/12/2026). Só aditiva: um
 * contador por execução do Temporal, que sobrevive à repetição da Activity. Não guarda conteúdo
 * nem dado pessoal. O número 0184 é da migração de outra frente (lote 3).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    create table ai_execution_calls (
      organization_id uuid not null references organizations(id) on delete cascade,
      execution_id text not null,
      calls integer not null default 1,
      created_at timestamptz not null default now(),
      primary key (organization_id, execution_id)
    )
  `.execute(db);
  await sql`alter table ai_execution_calls enable row level security`.execute(db);
  await sql`alter table ai_execution_calls force row level security`.execute(db);
  await sql`create policy ai_execution_calls_tenant on ai_execution_calls using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on ai_execution_calls to cmcrm_app`.execute(db);
  // Trilha (R5-05): a tabela não tem `id`; o `entity_id` sintético sai da chave (ver 0154).
  await sql`create trigger audit_ai_execution_calls after insert or update or delete on ai_execution_calls for each row execute function audit_log_capture_ext('', 'organization_id,execution_id', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists ai_execution_calls`.execute(db);
}
