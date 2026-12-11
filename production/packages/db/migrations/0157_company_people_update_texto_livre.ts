import { Kysely, sql } from "kysely";

/**
 * CRM-RES-A (R1) — a anonimização do titular passa a limpar também o cargo e o departamento do
 * VÍNCULO pessoa↔empresa (`company_people.title/department`), texto livre que sobrevivia ao
 * esquecimento. `cmcrm_app` só tinha SELECT, INSERT e DELETE nessa tabela (migration 0004), então
 * o UPDATE era negado.
 *
 * ## Regra
 * Concessão por COLUNA, só nas duas colunas de texto livre: o resto do vínculo (pessoa, empresa,
 * tipo, vigência) continua imutável para a aplicação. A tabela também não tinha política de UPDATE
 * (a RLS filtraria tudo em silêncio): entra uma, isolada por organização como as demais.
 *
 * ## Reversão
 * `down()` revoga a concessão; nenhum dado é tocado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`grant update (title, department) on company_people to cmcrm_app`.execute(db);
  await sql`
    create policy company_people_update on company_people for update
      using (organization_id = current_org_id())
      with check (organization_id = current_org_id())
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists company_people_update on company_people`.execute(db);
  await sql`revoke update (title, department) on company_people from cmcrm_app`.execute(db);
}
