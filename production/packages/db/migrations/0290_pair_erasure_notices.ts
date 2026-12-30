import { sql, type Kysely } from "kysely";

/**
 * R10, seção 13 — aviso de esquecimento entre as pontas. Só acrescenta.
 *
 * `origin = 'cmcrm'`: eliminação feita aqui, a linha é a fila de saída e nunca vira falha definitiva.
 * `origin = 'presales'`: pedido recebido do CMPCP, que uma pessoa decide. Nada é trocado sozinho.
 * A linha leva só identificador e instante; nunca é apagada pelo produto.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create table pair_erasure_notices (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references organizations on delete cascade,
    origin text not null check (origin in ('cmcrm', 'presales')),
    user_id text not null check (user_id ~ '^[A-Za-z0-9_.:-]{1,200}$'),
    erased_at timestamptz not null,
    pair_id text,
    created_at timestamptz not null default now(),
    delivered_at timestamptz,
    delivery_error text,
    decision text check (decision in ('swap_name', 'swap_name_remove_text', 'keep')),
    decision_reason text check (char_length(decision_reason) <= 1000),
    decided_by uuid references users on delete set null,
    decided_at timestamptz,
    check (decision is distinct from 'keep' or btrim(coalesce(decision_reason, '')) <> ''),
    unique (organization_id, origin, user_id))`.execute(db);
  await sql`alter table pair_erasure_notices enable row level security`.execute(db);
  await sql`alter table pair_erasure_notices force row level security`.execute(db);
  await sql`revoke all on pair_erasure_notices from public, cmcrm_app`.execute(db);
  await sql`create policy tenant on pair_erasure_notices for all to cmcrm_app
    using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on pair_erasure_notices to cmcrm_app`.execute(db);
  await sql`grant update (delivered_at, delivery_error, decision, decision_reason, decided_by, decided_at)
    on pair_erasure_notices to cmcrm_app`.execute(db);
  await sql`create trigger audit_pair_erasure_notices after insert or update or delete
    on pair_erasure_notices for each row
    execute function audit_log_capture_ext('decision_reason,delivery_error', '', 'full')`.execute(
    db,
  );
  await sql`alter table opportunity_messages add column privacy_acted_at timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`do $$begin if exists(select 1 from pair_erasure_notices) then raise exception 'Há avisos de esquecimento registrados: a volta os perderia.'; end if; end$$`.execute(
    db,
  );
  await sql`alter table opportunity_messages drop column privacy_acted_at`.execute(db);
  await sql`drop table pair_erasure_notices`.execute(db);
}
