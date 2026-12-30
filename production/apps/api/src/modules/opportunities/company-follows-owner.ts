import type { Transaction } from "kysely";
import type { Database } from "db";
import { sociosAcompanhamAConta } from "../companies/socios-candidatos.js";

/**
 * "Empresa acompanha" (decisão do dono, 08/12/2026, formulário via gerente): ao ATRIBUIR uma
 * oportunidade cuja empresa está SEM responsável, a empresa recebe o MESMO responsável. Caso que
 * motivou: no fluxo F3 do Pre-Sales ("Criar empresa e oportunidade"), a empresa e a oportunidade
 * nascem sem dono; o admin atribuía a oportunidade à vendedora e a empresa seguia "Sem responsável".
 *
 * PONTO ÚNICO da regra — todo caminho que grava `opportunities.owner_user_id` chama esta função
 * dentro da MESMA transação: criar, editar (inclui o lote `atribuir_responsavel`, que passa por
 * `update`), adotar da fila "Sem dono", repasse local da carteira e repasse por tipo (R06).
 * A oportunidade que o Pre-Sales cria pega o dono da própria empresa, então não há o que propagar.
 *
 * Só age quando a empresa está SEM dono (`owner_user_id is null`): nunca troca um dono existente e
 * nunca tira dono. O UPDATE cai no gatilho de auditoria genérico de `companies`, como qualquer
 * mudança de responsável. O destino já foi validado como ativo por quem chama.
 *
 * Devolve quantas empresas passaram a ter dono.
 */
export async function empresaAcompanhaDono(
  trx: Transaction<Database>,
  companyIds: readonly string[],
  ownerUserId: string,
): Promise<number> {
  if (companyIds.length === 0) return 0;
  const r = await trx
    .updateTable("companies")
    .set({ owner_user_id: ownerUserId })
    .where("id", "in", [...companyIds])
    .where("owner_user_id", "is", null)
    .executeTakeFirst();
  for (const companyId of companyIds) await sociosAcompanhamAConta(trx, companyId);
  return Number(r.numUpdatedRows ?? 0);
}
