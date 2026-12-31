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

export interface PropostaLiberada {
  id: string;
  versao: number;
  total: number;
  /** Há uma liberada anterior de total maior: só então um lote pode ter saído dela. */
  menorQueAnterior: boolean;
  /** Quanto ela baixou em relação à liberada anterior de maior total; 0 se não baixou. */
  queda: number;
  /** Lotes já separados depois que ela chegou: a mesma queda já os justificou. */
  jaJustificou: string[];
}

/**
 * A proposta que trava o valor, com o que dá para saber sobre um lote ter saído dela. O CMPCP não
 * diz quais lotes a proposta cobre: o total menor é condição necessária e quem confirma é o gestor.
 */
export async function propostaLiberada(
  trx: Transaction<Database>,
  opportunityId: string,
): Promise<PropostaLiberada | null> {
  if ((await versaoQueTravaOValor(trx, opportunityId)) === null) return null;
  const { rows } = await sql<{
    id: string;
    versao: number;
    total: string;
    descartada: boolean;
    criada: Date;
  }>`select p.id, ppp.presales_version as versao, p.total_value as total,
         p.presales_discarded_at is not null as descartada, p.created_at as criada
       from proposals p join presales_proposal_provenance ppp on ppp.proposal_id = p.id
      where p.opportunity_id = ${opportunityId}
        and ppp.presales_status in ('sent', 'accepted', 'expired')
        and coalesce(ppp.proposal_type, '') <> 'technical'
        and (p.total_value <> 0 or exists (select 1 from proposal_items i where i.proposal_id = p.id))
      order by p.created_at desc, p.version desc`.execute(trx);
  const i = rows.findIndex((r) => !r.descartada);
  const atual = rows[i]!;
  const total = Number(atual.total);
  const maior = Math.max(total, ...rows.slice(i + 1).map((r) => Number(r.total)));
  const { rows: separados } = await sql<{ lote: string }>`
    select distinct t.lot as lote from bid_leads o
      join bid_leads bl on bl.bid_id = o.bid_id and bl.lot_id is not null
      join bid_lots t on t.id = bl.lot_id
      join leads l on l.id = o.lead_id
     where l.converted_opportunity_id = ${opportunityId} and bl.created_at > ${atual.criada}
     order by 1`.execute(trx);
  return {
    id: atual.id,
    versao: atual.versao,
    total,
    menorQueAnterior: maior > total,
    queda: Math.round((maior - total) * 100) / 100,
    jaJustificou: separados.map((s) => s.lote),
  };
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
