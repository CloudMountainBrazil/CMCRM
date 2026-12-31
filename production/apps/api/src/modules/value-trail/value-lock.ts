import { ConflictException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import type { Database } from "db";

/**
 * Regra do dono: com proposta LIBERADA, o valor da oportunidade só muda por proposta liberada.
 * Liberada = veio do CMPCP já enviada (`sent` em diante), com preço e não descartada. Arquivar no
 * CRM não solta: o valor continua sendo o dela. Devolve a versão que vale, ou `null`.
 * Correlacionada com `opportunities.id`: é a mesma consulta que a ficha usa para dizer de onde vem.
 */
export const VERSAO_QUE_TRAVA_O_VALOR_SQL = sql<number | null>`(
  select ppp.presales_version
  from proposals p
  join presales_proposal_provenance ppp on ppp.proposal_id = p.id
  where p.opportunity_id = opportunities.id
    and p.presales_discarded_at is null
    and ppp.presales_status in ('sent', 'accepted', 'expired')
    and coalesce(ppp.proposal_type, '') <> 'technical'
    and (p.total_value <> 0 or exists (select 1 from proposal_items i where i.proposal_id = p.id))
  order by p.created_at desc, p.version desc
  limit 1
)`;

export async function versaoQueTravaOValor(
  trx: Transaction<Database>,
  opportunityId: string,
): Promise<number | null> {
  // Serializa com a chegada da proposta: quem esperar a linha já enxerga o que o outro gravou.
  await trx
    .selectFrom("opportunities")
    .select("id")
    .where("id", "=", opportunityId)
    .forNoKeyUpdate()
    .execute();
  const linha = await trx
    .selectFrom("opportunities")
    .select(VERSAO_QUE_TRAVA_O_VALOR_SQL.as("versao"))
    .where("id", "=", opportunityId)
    .executeTakeFirst();
  return linha?.versao ?? null;
}

export async function assertValorLivre(
  trx: Transaction<Database>,
  opportunityId: string,
): Promise<void> {
  const versao = await versaoQueTravaOValor(trx, opportunityId);
  if (versao === null) return;
  throw new ConflictException({
    code: "VALUE_LOCKED_BY_PROPOSAL",
    message: `O valor desta oportunidade vem da proposta liberada v${versao} e só muda com uma nova proposta liberada.`,
  });
}
