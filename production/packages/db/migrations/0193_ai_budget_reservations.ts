import { sql, type Kysely } from "kysely";

/**
 * Reserva de saldo de IA antes de cada chamada (R2-13 do parecer de 30/12/2026). Só aditiva.
 * Guarda valores e a identidade da operação; nenhum conteúdo nem dado pessoal.
 * Os números 0186 a 0192 estão reservados ao pacote Dez Frentes e precisam entrar antes desta
 * em qualquer banco preservado (o migrador não aceita ordem quebrada).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    create table ai_budget_reservations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      operation_key text not null,
      operation_ref text,
      attempt integer not null default 0,
      task_type text not null,
      period_key text not null,
      reserved_usd numeric(14,6) not null check (reserved_usd >= 0),
      charged_usd numeric(14,6),
      status text not null default 'aberta'
        check (status in ('aberta', 'incerta', 'liquidada', 'cancelada')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (organization_id, operation_key)
    )
  `.execute(db);
  await sql`create index ai_budget_reservations_periodo on ai_budget_reservations (organization_id, period_key, status)`.execute(
    db,
  );
  await sql`create index ai_budget_reservations_ref on ai_budget_reservations (organization_id, operation_ref)`.execute(
    db,
  );
  await sql`alter table ai_budget_reservations enable row level security`.execute(db);
  await sql`alter table ai_budget_reservations force row level security`.execute(db);
  await sql`create policy ai_budget_reservations_tenant on ai_budget_reservations using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on ai_budget_reservations to cmcrm_app`.execute(db);
  await sql`create trigger audit_ai_budget_reservations after insert or update or delete on ai_budget_reservations for each row execute function audit_log_capture_ext('', 'organization_id,operation_key', 'slim')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists ai_budget_reservations`.execute(db);
}
