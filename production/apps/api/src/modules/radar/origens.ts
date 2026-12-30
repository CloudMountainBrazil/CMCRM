import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import { NOMES } from "./estaduais/catalogo.js";
import type { Aviso, FonteId } from "./fonte.js";

/**
 * Origem dos dados do certame para a tela (L9): de onde veio, de quando é, com que licença, e os
 * itens e o edital. O PNCP prevalece; o portal do estado completa o que ele não trouxe.
 */
export async function origensDoCertame(trx: Transaction<Database>, certameId: string) {
  const { rows } = await sql<{ source: string; referencia: string; notice: Aviso | null }>`
    select o.source, o.external_ref as referencia, e.notice from bid_origins o
      left join radar_entries e on e.organization_id = o.organization_id
       and e.control = o.external_ref and e.bid_id = o.bid_id
     where o.bid_id = ${certameId}
     order by (o.source <> 'pncp'), o.created_at, o.external_ref`.execute(trx);
  const origens = rows.map((r) => {
    const catalogo = NOMES[r.source as FonteId];
    return {
      fonte: r.source,
      nome: catalogo?.nome ?? r.source,
      referencia: r.referencia,
      dadosDe: r.notice?.atualizadoEm ?? null,
      atribuicao: r.notice?.atribuicao ?? catalogo?.atribuicao ?? null,
      licenca: r.notice?.licenca ?? catalogo?.licenca ?? null,
      link: r.notice?.link ?? null,
    };
  });
  const comItens = rows.find((r) => r.notice?.itens?.length);
  const comEdital = rows.find((r) => r.notice?.arquivos?.length);
  return {
    certameId,
    origens,
    itens: {
      fonte: comItens?.source ?? null,
      lista: comItens?.notice?.itens ?? [],
      aviso: comItens ? null : "Itens não informados pela fonte.",
    },
    edital: {
      fonte: comEdital?.source ?? null,
      arquivos: comEdital?.notice?.arquivos ?? [],
      aviso: comEdital ? null : "Edital não informado pela fonte.",
    },
  };
}

/** Lead de licitação: o certame ao qual está ligado, ou null. */
export async function licitacaoDoLead(trx: Transaction<Database>, leadId: string) {
  const vinculo = await trx
    .selectFrom("bid_leads")
    .select("bid_id")
    .where("lead_id", "=", leadId)
    .executeTakeFirst();
  return vinculo ? origensDoCertame(trx, vinculo.bid_id) : null;
}
