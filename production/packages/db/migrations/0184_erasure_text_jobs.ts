import { sql, type Kysely } from "kysely";

/**
 * Esquecimento com volume: trabalho em lotes (`erasure_text_jobs`) e a versão já limpa do envelope
 * de demanda ainda não entregue (`erasure_demand_envelopes`), aplicada por gatilho na entrega.
 * `presales_demands.discarded_at` marca a demanda que falhou e foi descartada. Só aditiva. Nenhuma das duas tem gatilho de auditoria, de propósito.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table presales_demands add column discarded_at timestamptz`.execute(db);
  await sql`
    create table erasure_text_jobs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      subject_kind text not null check (subject_kind in ('pessoa', 'lead', 'usuario')),
      subject_id uuid not null,
      actor_user_id uuid,
      status text not null default 'pendente'
        check (status in ('pendente', 'andando', 'concluido', 'incompleto', 'falhou')),
      step integer not null default 0,
      after_id text,
      spec jsonb,
      state jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      finished_at timestamptz
    )`.execute(db);
  await sql`create index erasure_text_jobs_org_idx on erasure_text_jobs (organization_id)`.execute(
    db,
  );
  await sql`
    create table erasure_demand_envelopes (
      demand_id uuid primary key references presales_demands(id) on delete cascade,
      organization_id uuid not null references organizations(id) on delete cascade,
      envelope jsonb not null
    )`.execute(db);
  for (const [t, politica] of [
    ["erasure_text_jobs", "erasure_text_jobs_app"],
    ["erasure_demand_envelopes", "erasure_demand_envelopes_app"],
  ] as const) {
    await sql`alter table ${sql.table(t)} enable row level security`.execute(db);
    await sql`alter table ${sql.table(t)} force row level security`.execute(db);
    await sql`create policy ${sql.ref(politica)} on ${sql.table(t)} for all
      using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
      db,
    );
  }
  await sql`grant select, insert, update on erasure_text_jobs to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on erasure_demand_envelopes to cmcrm_app`.execute(
    db,
  );
  // Não há máscara na inserção da trilha: a conta do programa não tem como ocultar o que grava.
  // As linhas que a troca escreve são ocultadas DEPOIS, por `audit_log_subject_mask` (0165), que só
  // `cmcrm_retention` executa. A trilha de `presales_demands` não guarda `envelope` (0154).
  await sql`
    create function erasure_apply_demand_envelope() returns trigger
    language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
    declare limpo jsonb;
    begin
      delete from erasure_demand_envelopes
        where demand_id = new.id and organization_id = new.organization_id
        returning envelope into limpo;
      if limpo is not null then
        new.envelope := limpo;
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger presales_demands_erasure_envelope
      before update of delivery_status on presales_demands
      for each row when (new.delivery_status = 'entregue')
      execute function erasure_apply_demand_envelope()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists presales_demands_erasure_envelope on presales_demands`.execute(
    db,
  );
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  await sql`drop table if exists erasure_demand_envelopes`.execute(db);
  await sql`drop table if exists erasure_text_jobs`.execute(db);
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  await sql`alter table presales_demands drop column if exists discarded_at`.execute(db);
}
