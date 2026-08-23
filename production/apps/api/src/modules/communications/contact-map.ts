/**
 * Mapa de contato — quando o contato responde, por dia da semana e hora (doc 21 Fase 3).
 *
 * --- O que é uma "resposta recebida" ------------------------------------------------------
 * É uma mensagem `inbound` que chega DEPOIS de um `outbound` na mesma comunicação. Não é
 * qualquer inbound: o primeiro contato de alguém que nos escreveu do nada não é resposta a
 * nada, e contá-lo enche o mapa com o horário em que o mercado nos procura, que é outra
 * pergunta. Esta é a imagem espelhada exata de `CommunicationsService.getResponseTimeSamples`
 * (KPI "Tempo médio de resposta" de Meu Dia): lá se pareia inbound→outbound para medir quanto
 * NÓS demoramos; aqui se pareia outbound→inbound para saber quando ELES respondem. Mesma
 * varredura, mesma fonte (`communication_messages.sent_at`), sentido invertido.
 *
 * --- Por que o fuso do tenant, e não UTC (leia antes de "corrigir") ------------------------
 * ⚠ Isto DIVERGE do resto do sistema de propósito. A série diária de KPI é bucketizada em UTC
 * (`dayKey`, `common/trend-window.ts`), e o CMSaaS também — lá o bucket é o dia, e um dia em
 * UTC continua sendo um dia. Aqui a HORA DO DIA É o dado: o mapa existe para responder "às
 * 15h de terça o cliente responde", e 15h em UTC é 12h em São Paulo. Um mapa de horário
 * comercial bucketizado em UTC mostra o pico deslocado em três colunas e ensina o vendedor a
 * ligar na hora errada. Por isso a extração de dia/hora passa por `organizations.timezone`, e
 * NÃO deve ser uniformizada com o `dayKey` de `trend-window.ts`.
 *
 * `Intl.DateTimeFormat` é fixado em `en-US` de propósito: o índice do dia sai do nome curto em
 * inglês (`Sun`..`Sat`), que é estável, e não do locale do runtime, que não é. `hourCycle:
 * "h23"` é o que faz meia-noite sair como `00` e não como `24`.
 */

/** Uma mensagem já reduzida ao mínimo que o cálculo usa — o SELECT vive no serviço. */
export interface ContactMapMessageLike {
  communicationId: string;
  direction: string;
  sentAt: Date | string;
}

export interface ContactMapCell {
  /** 0 = domingo … 6 = sábado, no fuso da organização. */
  weekday: number;
  /** 0 … 23, no fuso da organização. */
  hour: number;
  count: number;
}

export interface ContactMapResult {
  /** Fuso IANA em que dia e hora foram apurados — a tela mostra, para o número ser lido certo. */
  timezone: string;
  /** Só as células com pelo menos uma resposta; a grade 7x24 é montada na tela. */
  cells: ContactMapCell[];
  /** Total de respostas recebidas na janela — `0` significa grade vazia, não erro. */
  total: number;
  /** Célula mais cheia. `null` quando não há nenhuma resposta. Empate: a mais cedo na semana. */
  peak: ContactMapCell | null;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Fuso inválido derruba `Intl.DateTimeFormat` no construtor. A coluna é validada na escrita
 * (`OrganizationsService.updateOperationalSettings`), então isto é cinto de segurança para
 * linha antiga ou semeada à mão: cai para UTC e o retorno DIZ que caiu, em vez de apresentar
 * horas erradas como se fossem do fuso pedido.
 */
function formatadorDe(timezone: string): { fmt: Intl.DateTimeFormat; usado: string } {
  try {
    return {
      fmt: new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        weekday: "short",
        hour: "2-digit",
        hourCycle: "h23",
      }),
      usado: timezone,
    };
  } catch {
    return {
      fmt: new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        weekday: "short",
        hour: "2-digit",
        hourCycle: "h23",
      }),
      usado: "UTC",
    };
  }
}

/**
 * Dia da semana e hora de um instante, no fuso já embutido no formatador. `null` para data
 * inválida ou parte ausente: uma célula `NaN-NaN` não é erro visível, é uma coluna a mais na
 * grade — some melhor do que aparece.
 */
function diaEHoraDe(
  sentAt: Date | string,
  fmt: Intl.DateTimeFormat,
): { weekday: number; hour: number } | null {
  const quando = new Date(sentAt);
  if (Number.isNaN(quando.getTime())) return null;

  const parts = fmt.formatToParts(quando);
  const nomeDoDia = parts.find((p) => p.type === "weekday")?.value;
  const horaTexto = parts.find((p) => p.type === "hour")?.value;
  if (nomeDoDia === undefined || horaTexto === undefined) return null;

  const weekday = WEEKDAY_INDEX[nomeDoDia];
  const hour = Number(horaTexto) % 24;
  if (weekday === undefined || !Number.isInteger(hour)) return null;
  return { weekday, hour };
}

/**
 * `messages` precisa vir ordenado por `communicationId` e depois `sentAt` — mesma pré-condição
 * (e mesmo `orderBy`) de `getResponseTimeSamples`. A varredura é de uma passada só e depende
 * dessa ordem para saber o que veio antes do quê.
 */
export function computeContactMap(
  messages: ContactMapMessageLike[],
  timezone: string,
): ContactMapResult {
  const { fmt, usado } = formatadorDe(timezone);
  const contagem = new Map<string, ContactMapCell>();
  let total = 0;

  let aguardandoResposta = false;
  let comunicacaoAtual: string | null = null;

  for (const message of messages) {
    if (message.communicationId !== comunicacaoAtual) {
      comunicacaoAtual = message.communicationId;
      aguardandoResposta = false;
    }
    if (message.direction === "outbound") {
      aguardandoResposta = true;
      continue;
    }
    if (message.direction !== "inbound" || !aguardandoResposta) continue;

    // A partir daqui é resposta recebida: só a PRIMEIRA depois de cada mensagem nossa conta.
    // Um cliente que manda cinco mensagens seguidas respondeu uma vez, não cinco.
    aguardandoResposta = false;

    const posicao = diaEHoraDe(message.sentAt, fmt);
    if (posicao === null) continue;
    const { weekday, hour } = posicao;

    const chave = `${weekday}-${hour}`;
    const celula = contagem.get(chave) ?? { weekday, hour, count: 0 };
    celula.count += 1;
    contagem.set(chave, celula);
    total += 1;
  }

  const cells = [...contagem.values()].sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
  // Empate resolvido pela ordem já aplicada (mais cedo na semana primeiro): apontar um pico
  // arbitrário entre iguais faria a mesma base sugerir horários diferentes a cada consulta.
  let peak: ContactMapCell | null = null;
  for (const cell of cells) {
    if (peak === null || cell.count > peak.count) peak = cell;
  }

  return { timezone: usado, cells, total, peak };
}
