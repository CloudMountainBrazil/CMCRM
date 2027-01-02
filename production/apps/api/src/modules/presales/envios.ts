import { sql, type Transaction } from "kysely";
import { enviosAbertos, type Database, type EnvioAberto } from "db";

/** LOTE18 — a fila de saída ao CMPCP como a tela a mostra: só o que não chegou. */
export interface EnvioParado {
  id: string;
  /** Só para a tela decidir o botão; nunca é mostrado. */
  tipo: EnvioAberto["kind"];
  /** Recusa definitiva: só sai se alguém mandar. */
  parado: boolean;
  /** O que é, em português. */
  oQue: string;
  demandId: string | null;
  opportunityId: string | null;
  oportunidade: string | null;
  desde: string;
  motivo: string;
  proximaTentativa: string | null;
  podeEnviarDeNovo: boolean;
}

const NOMES: Record<EnvioAberto["kind"], string> = {
  demanda: "Envio da demanda",
  arquivo: "Arquivo",
  atualizacao: "Atualização da oportunidade",
  cancelamento: "Cancelamento da demanda",
  mensagem: "Mensagem",
  leitura: "Aviso de leitura de mensagem",
  esquecimento: "Aviso de eliminação de uma pessoa",
  expurgo: "Pedido para apagar a cópia de um documento",
  verticais: "Lista de verticais",
};

/** Depois disto sem sair, mesmo sem erro, a tela mostra: nada fica preso sem aviso. */
const TOLERANCIA_MS = 2 * 60_000;

/** LOTE25: parado há mais de 90 dias, o retrato sai da fila; não há o que reenviar. */
function semRetrato(e: EnvioAberto): boolean {
  return e.kind === "atualizacao" && Boolean(e.parado) && e.corpo === null;
}

export async function lerEnvios(
  trx: Transaction<Database>,
  filtro: { demandIds?: string[] } = {},
): Promise<EnvioParado[]> {
  const abertos = await enviosAbertos(trx);
  const comProblema = new Set(abertos.filter((e) => e.parado || e.motivo).map((e) => e.grupo));
  const limite = Date.now() - TOLERANCIA_MS;
  const mostrados = abertos.filter(
    (e) =>
      (!filtro.demandIds || (e.demandId !== null && filtro.demandIds.includes(e.demandId))) &&
      (e.parado ||
        e.motivo !== null ||
        (e.bloqueado && comProblema.has(e.grupo)) ||
        e.criadoEm.getTime() < limite),
  );
  if (mostrados.length === 0) return [];

  const arquivos = mostrados.filter((e) => e.kind === "arquivo").map((e) => e.refId!);
  const nomes = arquivos.length
    ? await trx
        .selectFrom("presales_demand_documents")
        .select(["id", "filename"])
        .where("id", "in", arquivos)
        .execute()
    : [];
  const ids = [...new Set(mostrados.flatMap((e) => (e.opportunityId ? [e.opportunityId] : [])))];
  const oportunidades = ids.length
    ? await trx.selectFrom("opportunities").select(["id", "name"]).where("id", "in", ids).execute()
    : [];

  return mostrados
    .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime())
    .map((e) => {
      const arquivo = nomes.find((n) => n.id === e.refId)?.filename;
      return {
        id: e.id,
        tipo: e.kind,
        parado: Boolean(e.parado),
        oQue: e.kind === "arquivo" && arquivo ? `Arquivo ${arquivo}` : NOMES[e.kind],
        demandId: e.demandId,
        opportunityId: e.opportunityId,
        oportunidade: oportunidades.find((o) => o.id === e.opportunityId)?.name ?? null,
        desde: e.criadoEm.toISOString(),
        motivo: semRetrato(e)
          ? `${e.motivo ?? "Envio parado."} O conteúdo guardado foi apagado depois de 90 dias: mude algum dado da oportunidade e salve para enviar os dados atuais.`
          : (e.motivo ??
            (e.bloqueado
              ? "Aguardando o envio anterior desta demanda."
              : "Ainda não saiu. Se continuar assim, avise quem administra o sistema.")),
        proximaTentativa:
          e.parado || e.bloqueado || !e.motivo ? null : e.proximaTentativa.toISOString(),
        podeEnviarDeNovo: !e.bloqueado && !semRetrato(e),
      };
    });
}

/** Quando o CMPCP não respondeu: a hora da próxima tentativa, por mensagem. */
export async function proximasTentativas(
  trx: Transaction<Database>,
  kind: EnvioAberto["kind"],
): Promise<Map<string, string>> {
  const abertos = await enviosAbertos(trx);
  return new Map(
    abertos
      .filter((e) => e.kind === kind && e.motivo && !e.parado)
      .map((e) => [e.refId!, e.proximaTentativa.toISOString()]),
  );
}

/** LOTE20: a rotina de envio que está falhando nesta organização (a RLS esconde as outras). */
export interface FalhaDeEnvio {
  oQue: string;
  desde: string;
}

const FALHAS = {
  envios: "Os envios ao CMPCP estão parados por uma falha do sistema.",
  verticais: "A lista de verticais não está sendo conferida com o CMPCP.",
  retencao: "A limpeza dos envios antigos não está rodando.",
} as const;

export async function lerFalhas(trx: Transaction<Database>): Promise<FalhaDeEnvio[]> {
  const linhas = await trx
    .selectFrom("presales_envio_falhas")
    .select(["rotina", "desde"])
    .orderBy("desde", "asc")
    .execute();
  return linhas.map((l) => ({ oQue: FALHAS[l.rotina], desde: l.desde.toISOString() }));
}

/** "Enviar de novo" ou "Reenviar": o que espera sai na próxima volta, o parado volta à fila. */
export async function reabrirEnvios(
  trx: Transaction<Database>,
  filtro: { id: string } | { demandId: string },
): Promise<void> {
  let q = trx
    .updateTable("presales_update_sends")
    .set({
      stopped_at: null,
      send_error: null,
      attempts: 0,
      falhas_de_leitura: 0,
      // Em posse ou não: a tentativa em curso vê o pedido e não para o item.
      pedido_novo: true,
      next_attempt_at: new Date().toISOString(),
      // `refused` só muda na atualização: nos outros tipos fecha a linha para o código anterior.
      refused: sql<boolean>`kind <> 'atualizacao'`,
    })
    .where("done_at", "is", null)
    .where(sql<boolean>`(kind <> 'atualizacao' or body is not null)`);
  q =
    "id" in filtro
      ? q.where("id", "=", filtro.id)
      : q.where("demand_id", "=", filtro.demandId).where("stopped_at", "is", null);
  await q.execute();
}
