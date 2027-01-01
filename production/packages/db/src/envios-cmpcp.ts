import { sql, type Transaction } from "kysely";
import type { Database } from "./types.js";

/**
 * LOTE18: a leitura ÚNICA da fila de saída ao CMPCP. O entregador (worker) e a tela (API) decidem
 * daqui o que está aberto, parado, é o próximo da vez ou espera o anterior.
 */
export type TipoDeEnvio =
  | "demanda"
  | "arquivo"
  | "atualizacao"
  | "cancelamento"
  | "mensagem"
  | "leitura"
  | "esquecimento"
  | "expurgo"
  | "verticais";

export interface EnvioAberto {
  id: string;
  kind: TipoDeEnvio;
  refId: string | null;
  demandId: string | null;
  opportunityId: string | null;
  chave: string;
  corpo: unknown;
  /** Demanda, aviso, expurgo ou lista: dentro do grupo a ordem vale; entre grupos, não. */
  grupo: string;
  tentativas: number;
  falhasDeLeitura: number;
  motivo: string | null;
  criadoEm: Date;
  proximaTentativa: Date;
  /** Parado: só anda com "Enviar de novo". */
  parado: boolean;
  /** O próximo do grupo. */
  daVez: boolean;
  /** Espera um anterior do mesmo grupo. */
  bloqueado: boolean;
}

export async function enviosAbertos(trx: Transaction<Database>): Promise<EnvioAberto[]> {
  const { rows } = await sql<Omit<EnvioAberto, "daVez" | "bloqueado">>`
    select s.id, s.kind, coalesce(s.ref_id, s.id) as "refId", s.demand_id as "demandId",
           coalesce(s.opportunity_id, d.opportunity_id) as "opportunityId",
           s.idempotency_key as chave, s.body as corpo,
           coalesce(s.grupo, 'demanda:' || s.demand_id) as grupo,
           s.attempts as tentativas, s.falhas_de_leitura as "falhasDeLeitura",
           s.send_error as motivo, s.created_at as "criadoEm",
           s.next_attempt_at as "proximaTentativa",
           (s.stopped_at is not null or (s.kind = 'atualizacao' and s.refused)) as parado
      from presales_update_sends s
      left join presales_demands d on d.id = s.demand_id
     where s.done_at is null and (s.kind <> 'atualizacao' or s.sent_at is null)
     order by 8, s.ordem`.execute(trx);
  const grupos = new Map<string, boolean>();
  return rows.map((e) => {
    const jaTemDaVez = grupos.get(e.grupo) === true;
    // Parado só segura o grupo quando é a própria demanda: sem ela, nada mais existe do outro lado.
    const segura = !e.parado || e.kind === "demanda";
    const daVez = !jaTemDaVez && segura;
    if (daVez) grupos.set(e.grupo, true);
    return { ...e, daVez, bloqueado: jaTemDaVez && !e.parado };
  });
}
