import { sql, type Transaction } from "kysely";
import type { Database } from "./types.js";

/**
 * Prazo máximo que uma demanda não entregue pode guardar o nome de quem foi eliminado. É DECISÃO DO
 * DONO, ainda não tomada: `null` = sem prazo. Este é o único lugar onde ele se define.
 */
export const PRAZO_MAXIMO_DEMANDA_NAO_ENTREGUE_DIAS: number | null = null;

export function avisoDeDemandas(n: number): string {
  const prazo = PRAZO_MAXIMO_DEMANDA_NAO_ENTREGUE_DIAS;
  return (
    `${n} demanda(s) que citam esta pessoa ainda não foram entregues ao CMPCP: a cópia daqui só muda ` +
    "na entrega; se não for entregue, o nome permanece. A que falhou pode ser descartada em Dados e retenção." +
    (prazo === null ? "" : ` Prazo máximo: ${prazo} dias.`)
  );
}

export interface DemandaRetida {
  id: string;
  demandRef: string;
  status: string;
  opportunityId: string;
  /** Só a que falhou pode ser descartada: as outras ainda estão a caminho. */
  podeDescartar: boolean;
}

export async function listarDemandasRetidas(trx: Transaction<Database>): Promise<DemandaRetida[]> {
  const r = await sql<DemandaRetida>`
    select d.id, d.demand_ref as "demandRef", d.delivery_status as status,
      d.opportunity_id as "opportunityId", d.delivery_status = 'falhou' as "podeDescartar"
    from erasure_demand_envelopes e join presales_demands d on d.id = e.demand_id
    order by d.demand_ref limit 100`.execute(trx);
  return r.rows;
}

/**
 * Desiste de entregar uma demanda que falhou e aplica a versão sem o nome. Não apaga a demanda.
 * `false` = não há o que descartar (não existe, não falhou, ou não guarda versão limpa).
 */
export async function descartarDemandaRetida(
  trx: Transaction<Database>,
  demandId: string,
): Promise<boolean> {
  const r = await sql`
    update presales_demands d
    set envelope = e.envelope, discarded_at = now(),
      delivery_error = 'Descartada: citava uma pessoa eliminada. Não será reenviada.'
    from erasure_demand_envelopes e
    where d.id = ${demandId} and e.demand_id = d.id and d.delivery_status = 'falhou'`.execute(trx);
  if (Number(r.numAffectedRows ?? 0) === 0) return false;
  await sql`delete from erasure_demand_envelopes where demand_id = ${demandId}`.execute(trx);
  return true;
}
