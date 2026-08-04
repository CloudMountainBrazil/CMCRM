import { Kysely, sql } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create extension if not exists pg_trgm`.execute(db);
  await sql`create extension if not exists unaccent`.execute(db);
  await sql`create extension if not exists vector`.execute(db);

  // unaccent() é STABLE (depende de dicionário configurável em runtime), não IMMUTABLE —
  // por isso não pode ser usada direto em índice de expressão nem em coluna GENERATED.
  // Este wrapper fixa o dicionário 'unaccent' e declara IMMUTABLE, o que é seguro aqui
  // porque nunca trocamos de dicionário em produção (padrão documentado no doc 06 §8.2/§8.3).
  //
  // Função e dicionário precisam vir schema-qualificados (public.unaccent, não só
  // unaccent) — achado real deste spike: CREATE INDEX faz "inlining" de funções SQL
  // IMMUTABLE, e a resolução de nomes durante esse inlining não usa o mesmo search_path
  // da sessão (proteção pós-CVE-2018-1058 contra sequestro de search_path). Sem
  // qualificação plena, `create index ... using gin (f_unaccent(name) gin_trgm_ops)`
  // falha com "function unaccent(regdictionary, text) does not exist" mesmo a função
  // existindo e um SELECT direto funcionando — erro só aparece no contexto de índice.
  await sql`
    create or replace function f_unaccent(text) returns text as $$
      select public.unaccent('public.unaccent'::regdictionary, $1)
    $$ language sql immutable parallel safe strict
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists f_unaccent(text)`.execute(db);
  await sql`drop extension if exists vector`.execute(db);
  await sql`drop extension if exists unaccent`.execute(db);
  await sql`drop extension if exists pg_trgm`.execute(db);
}
