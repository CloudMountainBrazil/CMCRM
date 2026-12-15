import { Kysely, sql } from "kysely";

/**
 * CRM-Q3 (a) — decisão do dono, 15/12/2026: "amarrar ao par". Até aqui a demanda do pré-vendas
 * não sabia a qual par pertencia (`platform_presales_pair` é singleton): a elegibilidade de
 * organização do caminho secundário e a resolução por `demand_ref` valiam para QUALQUER par
 * verificado. Com um segundo par (outro cliente, outro ambiente), uma chave de par conhecia
 * organizações e demandas do primeiro.
 *
 * ## Entrada -> processo -> saída
 * 1. Toda demanda nova (enviada pelo vendedor ou espelho criada pelo pré-vendas) grava o `pair_id`
 *    que o CMSaaS declarou ao verificar a chave.
 * 2. A elegibilidade de organização e a resolução por `demand_ref` passam a exigir o mesmo par.
 * 3. Demanda ANTIGA, sem par, continua lida como hoje (leitura legada): `pair_id is null` casa
 *    com qualquer par verificado. Sem backfill — não há como provar de qual par ela veio.
 *
 * ## Reversão
 * `down()` remove o índice e a coluna; as demandas ficam.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table presales_demands add column pair_id text null`.execute(db);
  await sql`create index presales_demands_pair_idx on presales_demands (pair_id) where pair_id is not null`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists presales_demands_pair_idx`.execute(db);
  await sql`alter table presales_demands drop column pair_id`.execute(db);
}
