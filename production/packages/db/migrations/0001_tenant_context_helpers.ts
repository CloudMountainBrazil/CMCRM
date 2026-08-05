import { Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  // current_setting(name, true) devolve NULL (não erro) quando a GUC nunca foi setada —
  // organization_id = NULL nunca é verdadeiro, então a ausência de contexto falha fechado
  // por padrão. STABLE, não IMMUTABLE: seguro em política de RLS (padrão do ADR 0002 §3.2).
  await sql`
    create or replace function current_org_id() returns uuid as $$
      select nullif(current_setting('app.current_org_id', true), '')::uuid
    $$ language sql stable
  `.execute(db);

  await sql`
    create or replace function current_actor_user_id() returns uuid as $$
      select nullif(current_setting('app.current_user_id', true), '')::uuid
    $$ language sql stable
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists current_actor_user_id()`.execute(db);
  await sql`drop function if exists current_org_id()`.execute(db);
}
