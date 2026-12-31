import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "./types.js";

export type FonteDoCertame =
  "pncp" | "rs" | "pb" | "pe" | "ba" | "rj" | "es" | "manual" | "arquivo" | "fornecedores";

export interface CertameInformado {
  orgao: string;
  cnpjDoOrgao?: string | null;
  processo?: string | null;
  numero?: string | null;
  ano: number;
  titulo?: string | null;
  fonte: FonteDoCertame;
  /** Identificador da publicação na própria fonte (controle do PNCP, id do documento...). */
  referencia: string;
  /** Certame reconhecido por chave exata da fonte; a identidade completa continua valendo antes. */
  mesmoQue?: string;
}

export interface CertameRegistrado {
  bidId: string;
  novo: boolean;
  /** Há "pode ser a mesma licitação" à espera de uma pessoa: não há segundo lead até decidir. */
  temDuvida: boolean;
}

/**
 * A porta única de entrada de um certame, para toda fonte (dono, 30/12/2026: sem lead duplicado).
 * A mesma publicação volta para o mesmo certame, mesmo retificada; publicação nova entra no certame
 * de mesma identidade; o resto cria um certame, e o banco abre as dúvidas. Roda na transação
 * `withTenant()` de quem chama, serializada por organização e ano.
 */
export async function registrarCertame(
  trx: Transaction<Database>,
  organizationId: string,
  c: CertameInformado,
): Promise<CertameRegistrado> {
  await sql`select bid_lock(${organizationId}, ${c.ano})`.execute(trx);
  const origem = await trx
    .selectFrom("bid_origins")
    .select("bid_id")
    .where("source", "=", c.fonte)
    .where("external_ref", "=", c.referencia)
    .executeTakeFirst();
  let bidId = origem?.bid_id;
  let novo = false;
  if (!bidId) {
    const igual = await sql<{ id: string }>`
      select id from bid_exact(${organizationId}, ${c.orgao}, ${c.cnpjDoOrgao ?? null},
        ${c.processo ?? null}, ${c.numero ?? null}, ${c.ano}) as id limit 1`.execute(trx);
    bidId = igual.rows[0]?.id ?? c.mesmoQue;
    if (!bidId) {
      const criado = await trx
        .insertInto("bids")
        .values({
          organization_id: organizationId,
          agency_name: c.orgao,
          agency_tax_id: c.cnpjDoOrgao ?? null,
          process: c.processo ?? null,
          number: c.numero ?? null,
          year: c.ano,
          title: c.titulo ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      bidId = criado.id;
      novo = true;
    }
    await trx
      .insertInto("bid_origins")
      .values({
        organization_id: organizationId,
        bid_id: bidId,
        source: c.fonte,
        external_ref: c.referencia,
      })
      .execute();
  }
  const duvida = await trx
    .selectFrom("bid_doubts")
    .select("id")
    .where("state", "=", "pendente")
    .where((eb) => eb.or([eb("bid_id", "=", bidId), eb("other_bid_id", "=", bidId)]))
    .limit(1)
    .executeTakeFirst();
  return { bidId, novo, temDuvida: Boolean(duvida) };
}

/**
 * Ponto único do vínculo DIRETO entre licitação e oportunidade: evento de fornecedor registrado numa
 * oportunidade, sem lead. Quem cria lead, escolhe destino de evento ou apaga por retenção consulta
 * aqui; `bid_leads` sozinho não enxerga esse vínculo. Vale com a oportunidade ganha ou perdida, não
 * com a excluída. `bid` e `lot` são expressões SQL; com `lot`, o mesmo lote vem primeiro.
 */
export const oportunidadesDiretas = (bid: RawBuilder<unknown>, lot?: RawBuilder<unknown>) => {
  const mesmoLote = lot ? sql`(s.proposal->>'lot' = ${lot}) desc,` : sql``;
  return sql`
  select s.id as event_id, s.opportunity_id
    from supplier_events s
    join opportunities x on x.id = s.opportunity_id and x.deleted_at is null
   where s.bid_id = ${bid} and s.state = 'approved' and s.lead_id is null
     and s.opportunity_id is not null
   order by ${mesmoLote} s.decided_at desc, s.id desc`;
};

/**
 * Este certame (`mesmo`) ou um par dele que ninguém declarou diferente (`parecido`) já está numa
 * oportunidade sem lead? Nos dois casos não se abre lead.
 */
export async function oportunidadeDireta(
  trx: Transaction<Database>,
  bidId: string,
): Promise<"mesmo" | "parecido" | null> {
  const doPar = sql`b.id`;
  const r = await sql<{ mesmo: boolean }>`
    select b.id = ${bidId}::uuid as mesmo from bids b
     where b.merged_into is null and (b.id = ${bidId}::uuid or exists (
       select 1 from bid_doubts d where d.state <> 'diferente'
          and ${bidId}::uuid in (d.bid_id, d.other_bid_id) and b.id in (d.bid_id, d.other_bid_id)))
       and exists (${oportunidadesDiretas(doPar)})
     order by 1 desc limit 1`.execute(trx);
  const achado = r.rows[0];
  return achado ? (achado.mesmo ? "mesmo" : "parecido") : null;
}
