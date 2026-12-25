import { sql, type Kysely } from "kysely";

/**
 * Exportação da organização como trabalho do worker (25/12/2026). Só aditiva: uma tabela de
 * controle. O arquivo fica no armazenamento, por tempo limitado. Uma em preparo por organização.
 * Pedido, término, cancelamento e entrega vão para `audit_log` por quem executa a ação.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    create table tenant_exports (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      requested_by_user_id uuid references users(id) on delete set null,
      status text not null default 'preparando'
        check (status in ('preparando','pronto','falhou','cancelado','expirado')),
      storage_key text,
      total_rows bigint,
      size_bytes bigint,
      created_at timestamptz not null default now(),
      finished_at timestamptz,
      expires_at timestamptz
    )
  `.execute(db);
  await sql`create unique index tenant_exports_uma_por_vez on tenant_exports (organization_id) where status = 'preparando'`.execute(
    db,
  );
  await sql`alter table tenant_exports enable row level security`.execute(db);
  await sql`alter table tenant_exports force row level security`.execute(db);
  await sql`create policy tenant_exports_select on tenant_exports for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy tenant_exports_insert on tenant_exports for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy tenant_exports_update on tenant_exports for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on tenant_exports to cmcrm_app`.execute(db);
  await sql`create trigger audit_tenant_exports after insert or update or delete on tenant_exports for each row execute function audit_log_capture_ext('', '', 'full')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_tenant_exports on tenant_exports`.execute(db);
  await sql`drop table if exists tenant_exports`.execute(db);
}
