import { sql, type Kysely } from "kysely";

/**
 * LOTE24. Só acrescenta: CBS e IBS como o CMPCP mandou, no total da proposta e em cada linha
 * (`{ marca, cbs, ibs, ibs_uf?, ibs_mun? }`). Proposta antiga fica nula e não mostra nada.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  for (const tabela of ["proposals", "proposal_items"]) {
    await q(`alter table ${tabela} add column ibs_cbs jsonb
      constraint ${tabela}_ibs_cbs_obj_chk check (jsonb_typeof(ibs_cbs) = 'object')`);
  }
}

/**
 * LOTE25: a volta recusa quando já há CBS/IBS gravado. A conferência é uma restrição, e não um
 * `select`: a validação lê todas as linhas, sem o recorte de organização (RLS) do migrador.
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  const q = (s: string) => sql.raw(s).execute(db);
  await q(`set local lock_timeout = '5s'`);
  await q(`do $$ begin
      alter table proposals add constraint volta_0308 check (ibs_cbs is null);
      alter table proposal_items add constraint volta_0308 check (ibs_cbs is null);
    exception when check_violation then
      raise exception 'Há CBS/IBS gravado em proposta: a volta da 0308 apagaria o valor.';
    end $$`);
  await q(`alter table proposal_items drop column ibs_cbs`);
  await q(`alter table proposals drop column ibs_cbs`);
}
