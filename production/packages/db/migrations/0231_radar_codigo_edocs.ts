import { sql, type Kysely } from "kysely";

/**
 * L8E. O processo do E-Docs do ES é um código com letras ("2026-QQ3P7"). A comparação frouxa do 0188
 * guarda só os algarismos ("202637") e abria "pode ser a mesma licitação" entre certames sem relação
 * (112 de 115 dúvidas numa leitura real de 30/12/2026). Para esse formato, e só para ele, a
 * comparação passa a ser pelo código inteiro; o resto continua igual.
 */
async function trocar(db: Kysely<unknown>, de: string, para: string) {
  const r = await sql<{
    def: string;
  }>`select pg_get_functiondef('bid_after_write()'::regprocedure) as def`.execute(db);
  const def = r.rows[0]!.def;
  if (!def.includes(de)) throw new Error("bid_after_write mudou: revise a migração 0231");
  await sql.raw(def.replaceAll(de, para)).execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`create function bid_proc_frouxo(p_chave text) returns text
    language sql immutable set search_path = pg_catalog, public as $$
    select case when p_chave ~ '^20[0-9]{2}[a-z0-9]{5}$' and substr(p_chave, 5) ~ '[a-z]'
                then p_chave else bid_digits(p_chave) end
    $$`.execute(db);
  await trocar(db, "bid_digits(b.process_key)", "bid_proc_frouxo(b.process_key)");
  await trocar(db, "bid_digits(new.process_key)", "bid_proc_frouxo(new.process_key)");
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await trocar(db, "bid_proc_frouxo(", "bid_digits(");
  await sql`drop function bid_proc_frouxo(text)`.execute(db);
}
