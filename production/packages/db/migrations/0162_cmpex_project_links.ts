import { sql, type Kysely } from "kysely";

/**
 * CMPEX F7, K1-CRM-B (17/12/2026) — vínculo 1:N entre uma oportunidade ganha e os projetos que o
 * CMPEX abre a partir dela (um por `desdobramento`). SÓ ADITIVA.
 *
 * Quem define o `desdobramento` e o código do projeto é o CMPEX; o CMCRM só guarda o retorno, para a
 * ficha da oportunidade mostrar "esta venda virou estes projetos" e para impedir a segunda criação do
 * mesmo desdobramento (chave única). Não reaproveita `presales_demands.remote_project_id`, que é o
 * projeto do PreSales (um texto por demanda).
 *
 * Append-only para a aplicação: INSERT e SELECT, sem UPDATE nem DELETE. Repetir o mesmo vínculo é
 * neutro; trocar o projeto de um desdobramento já vinculado é conflito (409 na rota).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    create table opportunity_cmpex_projects (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references organizations(id) on delete cascade,
      opportunity_id uuid not null references opportunities(id),
      desdobramento text not null check (btrim(desdobramento) <> ''),
      cmpex_project_ref text not null check (btrim(cmpex_project_ref) <> ''),
      pair_id text,
      linked_at timestamptz not null default now(),
      constraint opportunity_cmpex_projects_desdobramento_uq
        unique (organization_id, opportunity_id, desdobramento),
      constraint opportunity_cmpex_projects_ref_uq unique (organization_id, cmpex_project_ref)
    )
  `.execute(db);
  await sql`alter table opportunity_cmpex_projects enable row level security`.execute(db);
  await sql`alter table opportunity_cmpex_projects force row level security`.execute(db);
  await sql`create policy opportunity_cmpex_projects_select on opportunity_cmpex_projects for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_cmpex_projects_insert on opportunity_cmpex_projects for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert on opportunity_cmpex_projects to cmcrm_app`.execute(db);
  await sql`create trigger audit_opportunity_cmpex_projects after insert or update or delete on opportunity_cmpex_projects for each row execute function audit_log_capture_ext('', '', 'full')`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_opportunity_cmpex_projects on opportunity_cmpex_projects`.execute(
    db,
  );
  await sql`drop table if exists opportunity_cmpex_projects`.execute(db);
}
