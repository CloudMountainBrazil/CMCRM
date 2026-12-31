import { sql, type Transaction } from "kysely";
import type { Database } from "db";
import type { Aviso } from "./fonte.js";
import { pareceRepetida } from "./mesmo-certame.js";

type Tx = Transaction<Database>;

/** O que quem digita, o arquivo ou o e-mail do portal dizem da licitação. */
export interface DadosDaLicitacao {
  orgao: string;
  cnpj?: string | null;
  processo?: string | null;
  numero?: string | null;
  ano: number;
  objeto?: string | null;
  valor?: number | null;
  prazo?: string | null;
}

/** Os dados informados na forma que a regra "Pode ser repetida" compara. Sem estado nem itens. */
export function comoAviso(d: DadosDaLicitacao): Aviso {
  return {
    referencia: "",
    orgao: d.orgao,
    cnpj: d.cnpj?.replace(/\D/g, "") || null,
    processo: d.processo?.trim() || null,
    numero: d.numero?.trim() || null,
    ano: d.ano,
    objeto: d.objeto?.trim() ?? "",
    uf: "",
    encerramento: d.prazo || null,
    abertura: null,
    sessao: null,
    orcamento: { valor: d.valor ?? null },
    itens: [],
  } as unknown as Aviso;
}

/**
 * A mesma trava da porta única (`registrarCertame`), também nos anos vizinhos e em ordem: duas
 * entradas ao mesmo tempo se enxergam, e a mesma compra sai como 2026 num lugar e 2027 noutro.
 */
export async function travarAnos(trx: Tx, organizationId: string, ano: number): Promise<void> {
  for (const a of [ano - 1, ano, ano + 1])
    await sql`select bid_lock(${organizationId}, ${a})`.execute(trx);
}

/**
 * Certames já conhecidos (do Radar ou informados) que parecem a mesma compra. Só aponta: quem junta
 * é uma pessoa.
 */
export async function certamesParecidos(trx: Tx, n: Aviso, excluir?: string): Promise<string[]> {
  const r = await sql<{ id: string; notice: Aviso | null; informado: DadosDaLicitacao | null }>`
    select b.id, e.notice, b.informed as informado from bids b
      left join radar_entries e on e.bid_id = b.id
     where b.merged_into is null and b.year between ${n.ano - 1} and ${n.ano + 1}
       and b.id is distinct from ${excluir ?? null}::uuid
       and (e.id is not null or b.informed is not null)
     order by b.id`.execute(trx);
  const achados = r.rows.filter((x) =>
    pareceRepetida(n, x.notice ?? comoAviso(x.informado as DadosDaLicitacao)),
  );
  return [...new Set(achados.map((x) => x.id))];
}

/** "Pode ser a mesma licitação": a pessoa decide. Decisão já tomada não volta a ser perguntada. */
export async function duvidar(trx: Tx, org: string, a: string, b: string): Promise<boolean> {
  const r = await sql`insert into bid_doubts (organization_id, bid_id, other_bid_id)
    select ${org}::uuid, ${a}::uuid, ${b}::uuid where not exists (select 1 from bid_doubts d
      where ${a}::uuid in (d.bid_id, d.other_bid_id) and ${b}::uuid in (d.bid_id, d.other_bid_id))
    on conflict do nothing returning id`.execute(trx);
  return r.rows.length > 0;
}

/** Certame recém-criado por uma pessoa ou pelo portal: guarda o que se sabe e abre as perguntas. */
export async function guardarEComparar(
  trx: Tx,
  organizationId: string,
  bidId: string,
  dados: DadosDaLicitacao,
): Promise<void> {
  await trx
    .updateTable("bids")
    .set({ informed: JSON.stringify(dados) })
    .where("id", "=", bidId)
    .execute();
  for (const outro of await certamesParecidos(trx, comoAviso(dados), bidId))
    await duvidar(trx, organizationId, bidId, outro);
}

/**
 * Antes de o arquivo virar oportunidade: certames com lead que parecem este, fora os que a pessoa
 * já declarou serem outros. Só lê.
 */
export async function parecidosComLead(
  trx: Tx,
  organizationId: string,
  dados: DadosDaLicitacao,
  saoOutras: readonly string[] = [],
) {
  await travarAnos(trx, organizationId, dados.ano);
  const ids = (await certamesParecidos(trx, comoAviso(dados))).filter(
    (id) => !saoOutras.includes(id),
  );
  if (!ids.length) return [];
  const r = await sql<{
    bidId: string;
    orgao: string;
    processo: string | null;
    numero: string | null;
    ano: number;
    responsavel: string | null;
  }>`select b.id as "bidId", b.agency_name as orgao, b.process as processo, b.number as numero,
            b.year as ano, u.name as responsavel
       from bids b
       join bid_leads bl on bl.bid_id = b.id and bl.lot_id is null
       join leads l on l.id = bl.lead_id and l.archived_at is null
       left join users u on u.id = l.owner_user_id
      where b.id = any(${ids}::uuid[])`.execute(trx);
  return r.rows;
}
