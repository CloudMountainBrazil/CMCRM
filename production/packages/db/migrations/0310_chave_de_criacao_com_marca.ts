import { sql, type Kysely } from "kysely";

/**
 * LOTE25. Só acrescenta. `gravada_em` e `criados` são escritos na MESMA transação que cria o
 * registro; `dono` e `visto_em` dizem qual processo está com o pedido e se ele segue vivo. Linha do
 * código anterior fica sem `dono` e continua com a regra antiga (vale um dia).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`alter table chaves_de_criacao
    add column dono uuid,
    add column visto_em timestamptz not null default now(),
    add column gravada_em timestamptz,
    add column criados jsonb`);
  await q(`grant update (dono, visto_em, gravada_em, criados) on chaves_de_criacao to cmcrm_app`);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table chaves_de_criacao drop column dono, drop column visto_em,
    drop column gravada_em, drop column criados`.execute(db);
}
