/**
 * F5 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D20) — a MÉDIA DA EQUIPE.
 *
 * ## Onde fica a fronteira, e por que ela é a decisão
 *
 * A D20 diz que toda solicitação mede tempo de resposta, e separa quem vê o quê: no CRM o
 * vendedor vê o tempo DAQUELA demanda e a MÉDIA da equipe; o desempenho **por pessoa** fica no
 * PreSales. O CRM tem o dado para violar isso — `presales_demands.remote_assigned_to` guarda o
 * NOME de quem assumiu, e agrupar por ele é uma linha de SQL. Não é feito aqui, e não deve ser:
 * o CRM não vira ranking de gente de outro time. Se algum dia esse número for pedido nesta tela,
 * a conversa é sobre mudar a D20, e não sobre acrescentar um `group by`.
 *
 * ## Por que a fonte são os EVENTOS, e não as colunas da demanda
 *
 * `presales_demands` guarda o estado corrente (`remote_assigned_at`, `remote_state_at`), que é o
 * retrato de agora. A medição precisa dos INSTANTES DO FATO, e são os eventos que os carregam —
 * `elapsed_since_sent_seconds` é calculado do lado do PreSales sobre os carimbos da transição, e
 * não sobre o instante em que a mensagem chegou aqui. Medir pelas colunas do retrato mediria a
 * rede junto do trabalho, que é exatamente o que a regra 3 do §4 do plano existe para impedir.
 */

/** Uma linha de evento, reduzida ao que a média precisa. */
export interface EventoParaMedia {
  demandId: string;
  event: string;
  occurredAt: string;
  elapsedSinceSentSeconds: number | null;
  elapsedSinceAssignedSeconds: number | null;
}

export interface MediaDaEquipe {
  /** Em segundos; `null` quando ninguém atingiu ainda aquela etapa na janela. */
  ateAssumirSegundos: number | null;
  ateAnaliseSegundos: number | null;
  ateConcluirSegundos: number | null;
  /** O denominador. Sem ele, "12 h" sobre uma demanda só passa por média. */
  amostraAteAssumir: number;
  amostraAteAnalise: number;
  amostraAteConcluir: number;
  demandas: number;
}

const VAZIA: MediaDaEquipe = {
  ateAssumirSegundos: null,
  ateAnaliseSegundos: null,
  ateConcluirSegundos: null,
  amostraAteAssumir: 0,
  amostraAteAnalise: 0,
  amostraAteConcluir: 0,
  demandas: 0,
};

function media(valores: number[]): number | null {
  if (valores.length === 0) return null;
  return Math.round(valores.reduce((a, b) => a + b, 0) / valores.length);
}

/**
 * A média da equipe, calculada sem banco — é a regra do número que o vendedor lê.
 *
 * Uma demanda contribui com UMA medição por etapa, a do PRIMEIRO evento daquele tipo. A distinção
 * importa: `reassigned` também é uma atribuição, e contar a segunda mediria quanto tempo o
 * pré-vendas levou para trocar de pessoa, não quanto levou para pegar o trabalho. Por isso a
 * chave é (demanda, etapa) e vence o evento mais antigo.
 *
 * Medição negativa é DESCARTADA. Ela existe quando os relógios dos dois lados estão fora de
 * sincronia, e somá-la puxaria a média para baixo em silêncio — o lado que produz o número já a
 * omite pela mesma razão, e aqui a guarda é a segunda linha de defesa.
 */
type Etapa = "assume" | "analysis" | "done";

/** Só três eventos medem etapa. `reassigned` fica FORA — ver o comentário abaixo. */
const ETAPA_DO_EVENTO: Record<string, Etapa> = {
  assigned: "assume",
  in_analysis: "analysis",
  completed: "done",
};

/** De qual campo de `elapsed` cada etapa tira o número. */
const CAMPO_DA_ETAPA: Record<
  Etapa,
  keyof Pick<EventoParaMedia, "elapsedSinceSentSeconds" | "elapsedSinceAssignedSeconds">
> = {
  assume: "elapsedSinceSentSeconds",
  analysis: "elapsedSinceAssignedSeconds",
  done: "elapsedSinceSentSeconds",
};

export function calcularMediaDaEquipe(eventos: readonly EventoParaMedia[]): MediaDaEquipe {
  if (eventos.length === 0) return VAZIA;

  const primeiroPorEtapa = new Map<string, { etapa: Etapa; evento: EventoParaMedia }>();
  const demandas = new Set<string>();

  for (const e of eventos) {
    demandas.add(e.demandId);
    // `reassigned` NÃO entra: também é uma atribuição, mas medi-la diria quanto
    // tempo o pré-vendas levou para TROCAR de pessoa, e não quanto levou para
    // pegar o trabalho.
    const etapa = ETAPA_DO_EVENTO[e.event];
    if (!etapa) continue;
    const chave = `${e.demandId}:${etapa}`;
    const atual = primeiroPorEtapa.get(chave);
    // O mais ANTIGO vence. Uma reentrega da mesma transição com outra chave
    // produz duas linhas na timeline (a F3 decidiu que repetir não é erro), e
    // contar as duas dobraria o peso daquela demanda na média.
    if (!atual || e.occurredAt < atual.evento.occurredAt)
      primeiroPorEtapa.set(chave, { etapa, evento: e });
  }

  const amostras: Record<Etapa, number[]> = { assume: [], analysis: [], done: [] };
  for (const { etapa, evento } of primeiroPorEtapa.values()) {
    const valor = evento[CAMPO_DA_ETAPA[etapa]];
    // Negativo é relógio fora de sincronia, e não trabalho instantâneo: somá-lo
    // puxaria a média para baixo em silêncio.
    if (valor !== null && valor >= 0) amostras[etapa].push(valor);
  }

  return {
    ateAssumirSegundos: media(amostras.assume),
    ateAnaliseSegundos: media(amostras.analysis),
    ateConcluirSegundos: media(amostras.done),
    amostraAteAssumir: amostras.assume.length,
    amostraAteAnalise: amostras.analysis.length,
    amostraAteConcluir: amostras.done.length,
    demandas: demandas.size,
  };
}
