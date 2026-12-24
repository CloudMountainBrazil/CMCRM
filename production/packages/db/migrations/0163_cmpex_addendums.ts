import { sql, type Kysely } from "kysely";

/**
 * CMPEX F7, K1-CRM-B (17/12/2026) — aditivos de contrato vindos do CMPEX (R5 02_ADITIVOS, C11/C12).
 * SÓ ADITIVA.
 *
 * ## O modelo
 * - `opportunities.kind` ('standard' | 'addendum') e `origin_opportunity_id`: a oportunidade de
 *   aditivo é uma oportunidade GANHA ligada à venda original. Só existe para delta POSITIVO.
 *   Delta negativo ou zero não vira oportunidade (uma ganha de valor 0 inflaria a contagem de ganhos
 *   e puxaria o ticket médio para baixo): vai só para o livro.
 * - `opportunity_addendum_ledger`: o LIVRO do aditivo, append-only. Cada evento do CMPEX
 *   (`addendum.client_accepted`) é uma linha com o delta ASSINADO. O aditivo do CMPEX termina em
 *   `aplicado` (R6): corrigir um aditivo aplicado é um NOVO aditivo de supressão, com delta negativo
 *   (outro `addendum_ref`), nunca a reescrita do anterior. O livro nunca se apaga; a receita líquida
 *   é a soma das linhas.
 *
 * ## O que o aditivo NÃO conta
 * O delta assinado entra SÓ na receita líquida, com moeda e sinal. Fora de negócios ganhos, taxa de
 * conversão e ticket médio (R5 l.123): por isso `kind <> 'addendum'` nas consultas dessas métricas.
 * Organização sem aditivo: todas as linhas são 'standard', e o resultado é idêntico ao de antes.
 *
 * ## Idempotência
 * `event_id` único e `(organization_id, addendum_ref, revision)` único: repetir o mesmo evento não
 * duplica; o mesmo (aditivo, revisão) com conteúdo diferente é conflito (a rota compara o sha256).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    alter table opportunities
      add column kind text not null default 'standard',
      add column origin_opportunity_id uuid
  `.execute(db);
  // `not valid` aqui e `validate` na 0172: a checagem das linhas antigas não bloqueia a escrita. Sem índice em
  // `origin_opportunity_id`: nenhuma consulta filtra oportunidades por essa coluna.
  await sql`
    alter table opportunities add constraint opportunities_origin_opportunity_id_fkey
      foreign key (origin_opportunity_id) references opportunities (id) not valid
  `.execute(db);
  await sql`alter table opportunities add constraint opportunities_kind_check check (kind in ('standard', 'addendum')) not valid`.execute(
    db,
  );

  await sql`
    create table opportunity_addendum_ledger (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      event_id uuid not null,
      event_type text not null check (event_type = 'addendum.client_accepted'),
      addendum_ref text not null check (btrim(addendum_ref) <> ''),
      revision bigint not null check (revision >= 1),
      origin_opportunity_id uuid not null references opportunities(id),
      addendum_opportunity_id uuid references opportunities(id),
      signed_amount_delta numeric(14,2) not null,
      currency text not null check (currency ~ '^[A-Z]{3}$'),
      contract_ref text,
      payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
      occurred_at timestamptz not null,
      created_at timestamptz not null default now(),
      constraint opportunity_addendum_ledger_event_uq unique (organization_id, event_id),
      constraint opportunity_addendum_ledger_rev_uq unique (organization_id, addendum_ref, revision)
    )
  `.execute(db);
  await sql`create index opportunity_addendum_ledger_origin_idx on opportunity_addendum_ledger (organization_id, origin_opportunity_id)`.execute(
    db,
  );
  await sql`create index opportunity_addendum_ledger_period_idx on opportunity_addendum_ledger (organization_id, occurred_at)`.execute(
    db,
  );
  await sql`alter table opportunity_addendum_ledger enable row level security`.execute(db);
  await sql`alter table opportunity_addendum_ledger force row level security`.execute(db);
  await sql`create policy opportunity_addendum_ledger_select on opportunity_addendum_ledger for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_addendum_ledger_insert on opportunity_addendum_ledger for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on opportunity_addendum_ledger to cmcrm_app`.execute(db);
  await sql`
    create function opportunity_addendum_ledger_append_only() returns trigger language plpgsql as $$
    begin
      raise exception 'opportunity_addendum_ledger e append-only (sem UPDATE): a reversao e um novo evento compensatorio'
        using errcode = '55000';
    end
    $$
  `.execute(db);
  await sql`create trigger opportunity_addendum_ledger_append_only before update on opportunity_addendum_ledger for each row execute function opportunity_addendum_ledger_append_only()`.execute(
    db,
  );
  await sql`create trigger audit_opportunity_addendum_ledger after insert or update or delete on opportunity_addendum_ledger for each row execute function audit_log_capture_ext('', '', 'full')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_opportunity_addendum_ledger on opportunity_addendum_ledger`.execute(
    db,
  );
  await sql`drop table if exists opportunity_addendum_ledger`.execute(db);
  await sql`drop function if exists opportunity_addendum_ledger_append_only()`.execute(db);
  await sql`drop index if exists opportunities_origin_idx`.execute(db);
  await sql`alter table opportunities drop constraint if exists opportunities_kind_check`.execute(
    db,
  );
  await sql`alter table opportunities drop column if exists origin_opportunity_id, drop column if exists kind`.execute(
    db,
  );
}
