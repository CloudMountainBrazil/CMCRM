import { sql, type Kysely } from "kysely";

/**
 * Arquivos que a retenção ainda tem de apagar do armazenamento. A chave entra na mesma transação
 * que apaga a linha; o arquivo sai depois do commit. Se o processo morrer no meio, a próxima
 * varredura termina o serviço: não sobra órfão nem linha apontando para arquivo apagado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table retention_file_queue (
    organization_id uuid not null references organizations on delete cascade,
    storage_key text not null,
    created_at timestamptz not null default now(),
    primary key (organization_id, storage_key))`.execute(db);
  await sql`alter table retention_file_queue enable row level security`.execute(db);
  await sql`alter table retention_file_queue force row level security`.execute(db);
  await sql`revoke all on retention_file_queue from public, cmcrm_app`.execute(db);
  await sql`create policy tenant on retention_file_queue for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  // Só para a varredura achar quem tem pendência, mesmo com a política já desligada.
  await sql`create policy retention_file_queue_select_scheduler on retention_file_queue for select
    to cmcrm_app using (current_setting('app.is_scheduler', true) = 'true')`.execute(db);
  await sql`grant select, insert, delete on retention_file_queue to cmcrm_app`.execute(db);
  await sql`create trigger audit_retention_file_queue after insert or update or delete on retention_file_queue
    for each row execute function audit_log_capture_ext('', 'organization_id,storage_key', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`do $$begin if exists (select 1 from retention_file_queue)
    then raise exception 'há arquivos esperando exclusão: rode a retenção antes de reverter'; end if; end$$`.execute(
    db,
  );
  await sql`drop table retention_file_queue`.execute(db);
}
