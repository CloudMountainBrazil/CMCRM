import { Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  // current_setting(name, true) devolve NULL (não erro) quando a GUC nunca foi setada
  // nesta sessão/transação — nullif cobre também o caso de set_config('', ...) explícito.
  // STABLE (não IMMUTABLE): o valor pode mudar dentro da mesma query se a GUC mudar,
  // mas isso nunca acontece dentro de uma única transação (set_config com is_local=true
  // é fixado no BEGIN de withTenant()), então é seguro em política de RLS.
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
