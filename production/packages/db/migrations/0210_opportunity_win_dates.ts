import { sql, type Kysely } from "kysely";

/**
 * Data efetiva confirmada da venda (R4-8.3 do parecer de 30/12/2026; decisão do dono no mesmo dia:
 * conta a data em que a venda foi fechada, não o dia do lançamento). Só aditiva e só de acréscimo:
 * cada ganho confirmado e cada correção é uma linha nova (`previous_date` guarda o que valia antes),
 * e vale a de maior `seq` do ganho (`history_id`). Ganho sem linha conta no dia do registro.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`
    create table opportunity_win_dates (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      organization_id uuid not null references organizations(id) on delete cascade,
      opportunity_id uuid not null references opportunities(id) on delete cascade,
      history_id uuid not null references opportunity_stage_history(id) on delete cascade,
      effective_date date not null,
      previous_date date,
      justification text,
      recorded_by_user_id uuid references users(id) on delete set null,
      recorded_at timestamptz not null default now()
    )
  `.execute(db);
  await sql`create index opportunity_win_dates_history on opportunity_win_dates (history_id, seq desc)`.execute(
    db,
  );
  await sql`create index opportunity_win_dates_opportunity on opportunity_win_dates (opportunity_id, seq desc)`.execute(
    db,
  );
  await sql`alter table opportunity_win_dates enable row level security`.execute(db);
  await sql`alter table opportunity_win_dates force row level security`.execute(db);
  await sql`create policy opportunity_win_dates_select on opportunity_win_dates for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_win_dates_insert on opportunity_win_dates for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on opportunity_win_dates to cmcrm_app`.execute(db);
  // Trilha: datas e autor entram; a justificativa (texto livre) fica só na linha, que não muda.
  await sql`create trigger audit_opportunity_win_dates after insert or update or delete on opportunity_win_dates for each row execute function audit_log_capture_ext('justification', '')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists opportunity_win_dates`.execute(db);
}
