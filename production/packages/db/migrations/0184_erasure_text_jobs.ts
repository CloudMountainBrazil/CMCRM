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
      envelope jsonb not null,
      ref uuid
    )`.execute(db);
  for (const [t, politica] of [
    ["erasure_text_jobs", "erasure_text_jobs_app"],
    ["erasure_demand_envelopes", "erasure_demand_envelopes_app"],
  ] as const) {
    await sql`alter table ${sql.table(t)} enable row level security`.execute(db);
    await sql`alter table ${sql.table(t)} force row level security`.execute(db);
    await sql`create policy ${sql.ref(politica)} on ${sql.table(t)} for all to cmcrm_app
      using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
      db,
    );
  }
  await sql`grant select, insert, update on erasure_text_jobs to cmcrm_app`.execute(db);
  await sql`grant select, insert, update, delete on erasure_demand_envelopes to cmcrm_app`.execute(
    db,
  );
  await sql`
    create function erasure_apply_demand_envelope() returns trigger language plpgsql as $$
    declare limpo jsonb; por uuid;
    begin
      delete from erasure_demand_envelopes where demand_id = new.id
        returning envelope, ref into limpo, por;
      if limpo is not null then
        new.envelope := limpo;
        perform set_config('cmcrm.erasure_scrub', 'on', true),
          set_config('cmcrm.erasure_ref_kind', 'entrega', true),
          set_config('cmcrm.erasure_ref', coalesce(por::text, ''), true);
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger presales_demands_erasure_envelope
      before update of delivery_status on presales_demands
      for each row when (new.delivery_status = 'entregue')
      execute function erasure_apply_demand_envelope()`.execute(db);
  // Os gatilhos AFTER disparam em ordem de nome: este desliga a marca depois do de auditoria.
  await sql`
    create function erasure_scrub_off() returns trigger language plpgsql as $$
    begin
      perform set_config('cmcrm.erasure_scrub', 'off', true);
      return null;
    end $$`.execute(db);
  await sql`
    create trigger zzz_erasure_scrub_off after update of delivery_status on presales_demands
      for each row execute function erasure_scrub_off()`.execute(db);
  // Trilha: enquanto a troca do esquecimento escreve, a linha nasce com o ato (tabela, id, ação,
  // autor) e sem o conteúdo, que ainda cita o titular. Antes do gatilho do encadeamento, para o
  // hash valer sobre o que fica. Nenhuma linha antiga é tocada.
  await sql`
    create function audit_log_erasure_mask() returns trigger language plpgsql
    set search_path = pg_catalog, public as $$
    begin
      if coalesce(current_setting('cmcrm.erasure_scrub', true), 'off') = 'on' then
        -- A linha diz que foi ocultada e por qual pedido. 'type', 'kind' e uuid sobrevivem a
        -- uma nova passada de audit_mask_owned.
        new.changes := coalesce(audit_mask_owned(new.changes, null), '{}'::jsonb)
          || jsonb_build_object('ocultado', jsonb_build_object(
            'type', 'esquecimento',
            'kind', nullif(current_setting('cmcrm.erasure_ref_kind', true), ''),
            'ref', nullif(current_setting('cmcrm.erasure_ref', true), '')));
      end if;
      return new;
    end $$`.execute(db);
  await sql`
    create trigger audit_log_a0_erasure_mask before insert on audit_log
      for each row execute function audit_log_erasure_mask()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_log_a0_erasure_mask on audit_log`.execute(db);
  await sql`drop function if exists audit_log_erasure_mask()`.execute(db);
  await sql`drop trigger if exists zzz_erasure_scrub_off on presales_demands`.execute(db);
  await sql`drop function if exists erasure_scrub_off()`.execute(db);
  await sql`drop trigger if exists presales_demands_erasure_envelope on presales_demands`.execute(
    db,
  );
  await sql`drop function if exists erasure_apply_demand_envelope()`.execute(db);
  await sql`drop table if exists erasure_demand_envelopes`.execute(db);
  await sql`drop table if exists erasure_text_jobs`.execute(db);
  await sql`alter table presales_demands drop column if exists discarded_at`.execute(db);
}
