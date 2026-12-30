import { sql, type Kysely } from "kysely";

/**
 * L8 (Radar, coleta).
 *
 * - `radar_tracks` passa a ser por FONTE: as estaduais (L8E) entram sem mudar tabela.
 * - `radar_pending`: um edital por linha, com tentativa, próxima hora e o que já foi lido dos itens.
 *   Um edital que falha não segura a página, e a leitura longa retoma de onde parou.
 * - Dúvida pelo número longo do processo: o PNCP publica o MESMO certame duas vezes, com CNPJ,
 *   nome do órgão e número de controle diferentes (BA, 30/12/2026). A trava de identidade do 0188
 *   não alcança esse caso; aqui o banco abre "pode ser a mesma licitação" e recusa o segundo lead.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table radar_tracks add column source text not null default 'pncp'
    check (source in ('pncp','rs','pb','pe','ba','rj','es'))`.execute(db);
  await sql`alter table radar_tracks drop constraint radar_tracks_pkey,
    add primary key (organization_id, source, uf, modality),
    drop constraint radar_tracks_modality_check,
    add constraint radar_tracks_modality_check check (modality between 0 and 99)`.execute(db);

  await sql`create table radar_pending (
 id uuid not null default gen_random_uuid() unique,
 organization_id uuid not null references radar_profiles on delete cascade,
 source text not null check (source in ('pncp','rs','pb','pe','ba','rj','es')),
 reference text not null check (btrim(reference) <> ''),
 raw jsonb not null, partial jsonb,
 attempts integer not null default 0, last_error text, alerted_at timestamptz,
 next_run timestamptz not null default now(),
 created_at timestamptz not null default now(),
 primary key (organization_id, source, reference))`.execute(db);
  await sql`create index radar_pending_due on radar_pending (organization_id, next_run)`.execute(
    db,
  );
  await sql`alter table radar_pending enable row level security`.execute(db);
  await sql`alter table radar_pending force row level security`.execute(db);
  await sql`revoke all on radar_pending from public, cmcrm_app`.execute(db);
  await sql`create policy tenant on radar_pending for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on radar_pending to cmcrm_app`.execute(db);
  await sql`create trigger audit_radar_pending after insert or update or delete on radar_pending
    for each row execute function audit_log_capture_ext('raw,partial', 'organization_id,source,reference', 'slim')`.execute(
    db,
  );

  // Sequencial do número da compra, escrito de qualquer jeito: "19180PE2182026" e "0218/2026" são 218.
  await sql`create function bid_seq(p_chave text, p_ano integer) returns text
    language sql immutable set search_path = pg_catalog as $$
    select nullif(ltrim(case when length(d) > 4 and right(d, 4) = p_ano::text then left(d, -4) else d end, '0'), '')
      from (select substring(p_chave from '[0-9]+$') as d) t
    $$`.execute(db);
  // Processo com 12 algarismos ou mais é específico o bastante para levantar dúvida. Nunca une.
  await sql`create function bid_after_write_processo() returns trigger
    language plpgsql set search_path = pg_catalog, public as $$
  begin
    if new.merged_into is null and coalesce(current_setting('app.certame_import', true), '') <> 'on'
      and length(bid_digits(new.process_key)) >= 12 then
      insert into bid_doubts (organization_id, bid_id, other_bid_id)
      select new.organization_id, new.id, b.id from bids b
       where b.organization_id = new.organization_id and b.year = new.year and b.id <> new.id
         and b.merged_into is null
         and bid_digits(b.process_key) = bid_digits(new.process_key)
         and bid_seq(b.number_key, b.year) = bid_seq(new.number_key, new.year)
         and not exists (select 1 from bid_doubts d where d.organization_id = new.organization_id
                           and new.id in (d.bid_id, d.other_bid_id) and b.id in (d.bid_id, d.other_bid_id))
      on conflict do nothing;
    end if;
    return null;
  end $$`.execute(db);
  await sql`create trigger bid_after_write_processo after insert or update of process, number, year
    on bids for each row execute function bid_after_write_processo()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`do $$begin if exists (select 1 from radar_tracks where source <> 'pncp' or modality = 0)
    then raise exception 'Há buscas de outras fontes; reverta apenas a aplicação.'; end if; end$$`.execute(
    db,
  );
  await sql`drop trigger bid_after_write_processo on bids`.execute(db);
  await sql`drop function bid_after_write_processo(), bid_seq(text, integer)`.execute(db);
  await sql`drop table radar_pending`.execute(db);
  await sql`alter table radar_tracks drop constraint radar_tracks_pkey,
    add primary key (organization_id, uf, modality),
    drop constraint radar_tracks_modality_check,
    add constraint radar_tracks_modality_check check (modality between 1 and 99),
    drop column source`.execute(db);
}
