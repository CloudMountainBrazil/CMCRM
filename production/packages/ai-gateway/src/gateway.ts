// O único caminho pelo qual o CMCRM fala com um provedor de IA.
//
// ## Por que existe (D11, ADR 0013 §2.5)
//
// Até a Fase 4 do doc 14 havia SETE caminhos de saída para a OpenAI espalhados pelos dois
// processos, cada um com a própria `fetch` e a própria chave (`process.env.OPENAI_API_KEY` ou a
// credencial da organização em `ai_credentials`). O efeito prático não era de arquitetura: era de
// dinheiro. Uma chamada que sai daqui direto para o provedor **não gera linha em
// `ai_proxy_usage_logs`** do CMSaaS — ela acontece, custa, e some da conta. É por isso que o
// painel do CMSaaS mostrava US$ 0,0029 (só o botão de teste) enquanto o produto tinha gasto
// US$ 0,079 de verdade.
//
// O dono resolveu a questão em 23/08/2026 com uma regra categórica: *"toda chamada de IA deve
// passar pelo CMSaaS. Como vou bilhetar?"*. Este arquivo é essa regra escrita em código.
//
// ## Por que um pacote, e não uma cópia por processo
//
// `apps/api` e `infra/temporal` chamam IA os dois. O repositório já carrega duplicações
// deliberadas entre eles (`agent-catalog.ts`, `token-crypto.ts` antes da consolidação), e o preço
// delas está medido nesta mesma fase: o catálogo de tarefas duplicado entre CMCRM e CMSaaS chegou
// a 6 entradas contra 14, com duas grafadas errado. Um cliente de IA duplicado divergiria no
// primeiro campo novo — e o campo novo desta fase é justamente a atribuição, que precisa sair
// idêntica dos dois lados para o painel do CMSaaS somar certo.
//
// ## O comportamento em falha é o assunto central (D16)
//
// Com o proxy obrigatório, toda IA do produto passa a depender da rede até `saasmanager-01`. O
// dono decidiu **híbrido por natureza da chamada**, e a distinção não é técnica, é de quem está
// esperando:
//
//  - **`sincrono`** — há uma pessoa parada diante da tela (copiloto, Meu Dia, comando em
//    linguagem natural). Falha vira `{ ok: false, motivo }` com texto que ela entende, na hora.
//    Retentar por conta própria a deixaria olhando para um spinner sem explicação.
//  - **`assincrono`** — é trabalho de fundo em Activity do Temporal (briefing, análise agendada,
//    agente de inbound). A exceção **propaga**, e o retry do Temporal cuida — que é o mecanismo
//    que já existe, já é durável, e já tem backoff. Enfileirar à mão aqui seria reconstruir pior
//    o que o orquestrador faz de graça.
//
// **Nenhum dos dois cai na chave própria.** Um fallback silencioso tiraria o gasto da governança
// exatamente no momento em que ninguém está observando, e faria a tela de consumo do CMSaaS
// mentir por omissão — que é o estado do qual esta fase está saindo.
//
// ## Sem plataforma, sem IA (dono, 22/12/2026; parecer jurídico, questão 20)
//
// A exceção da D17 (chamar o provedor direto com a chave da instalação) foi DESLIGADA e o código
// saiu. Nenhum conteúdo do cliente tem outro destino além do ai-proxy do CMSaaS: se ele falha, a
// operação de IA fica indisponível, e nada é enfileirado, encaminhado nem cobrado por aqui.
// Reabrir exige avaliação jurídica própria.

import { createHash, randomUUID } from "node:crypto";
import {
  consultarDesfecho,
  medirPedido,
  pedirTeto,
  perfilDaTarefa,
  type Desfecho,
  type OperacaoDeIa,
  type PedidoDeTeto,
} from "./teto.js";

/** Onde a chamada nasce, e portanto o que fazer quando ela falha. Ver D16 acima. */
export type NaturezaDaChamada = "sincrono" | "assincrono";

export interface SaldoReservado {
  /** Chave a enviar quando a reserva retoma uma chamada que o CMSaaS mandou reenviar. */
  chave?: string;
  /** A chamada anterior com esta chave ficou sem desfecho: uma recusa agora não a apaga. */
  reenvio?: boolean;
  /** `perdida`: cobrada, mas a resposta não chegou. */
  liquidar(custoUsd: number, perdida?: boolean): Promise<void>;
  cancelar(): Promise<void>;
  marcarIncerta(): Promise<void>;
}

export interface SaldoRecusado {
  recusa: string;
  motivo: string;
}

export interface PedidoDeReserva {
  taskType: string;
  chave: string;
  /** O máximo que o CMSaaS garante cobrar por esta chamada. */
  tetoUsd: number;
  quoteId: string;
  ptax: number | null;
  consultar(chave: string): Promise<Desfecho | null>;
}

export type Reservador = ((pedido: PedidoDeReserva) => Promise<SaldoReservado | SaldoRecusado>) & {
  /** Recusa que dispensa até o pedido de teto (IA desligada, sem organização). */
  conferir?: () => Promise<SaldoRecusado | null>;
};

/** A reserva foi negada: nada saiu do produto. Repetir não muda o saldo nem a configuração. */
export class RecusaDeSaldoError extends Error {
  readonly nonRetryable = true;
  constructor(
    message: string,
    readonly recusa: string,
  ) {
    super(message);
    this.name = "RecusaDeSaldoError";
  }
}

export interface GatewayOptions {
  /**
   * Reserva do teto da chamada ANTES de cada ida ao CMSaaS (R2-13). Obrigatória: um chamador
   * novo sem reserva não compila.
   */
  reservarSaldo: Reservador;
  /** Chamado antes de CADA ida ao proxy; lança para barrar a chamada (limite por execução). */
  antesDeChamar?: () => Promise<void>;
  baseUrl: string;
  apiKey: string;
  natureza: NaturezaDaChamada;
  /**
   * Cabeçalho `Idempotency-Key` desta chamada LÓGICA — o mesmo valor em toda repetição dela
   * (retry do Temporal, `callWithRetry`). Quem retenta gera a chave UMA vez, antes da primeira
   * tentativa, e a leva no input da Activity. Ausente, o gateway sorteia uma por chamada: vale
   * para quem não retenta (chamada síncrona), mas não protege um retry. É só um identificador —
   * nunca derive dele nem guarde junto dele o conteúdo da pergunta ou da resposta (LGPD).
   */
  idempotencyKey?: string;
}

/**
 * Chave de um passo dentro de uma chamada lógica maior (lote N de embeddings, passo N do laço
 * do agente): estável para o mesmo (base, passo), distinta entre passos. Sem base, devolve
 * `undefined` e o gateway sorteia uma — o retry deixa de ser coberto, mas nada quebra.
 */
export function chaveDoPasso(base: string | undefined, passo: string | number): string | undefined {
  if (!base) return undefined;
  const h = createHash("sha256").update(`${base}:${passo}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/**
 * Quem, dentro do produto, causou esta chamada. Os três campos viajam até
 * `ai_proxy_usage_logs.actor_ref/agent_key/trigger_type` e são o que faz o painel do CMSaaS
 * responder "para onde está indo o dinheiro" em vez de só "quanto".
 *
 * `actorRef` passou a poder ser o NOME legível do usuário em 23/08/2026 (D12) — antes o CMSaaS
 * recusava com 400 qualquer valor com "@", espaço ou acento. As consequências de privacidade
 * dessa mudança estão declaradas em `docs/cdc/07-privacy-security-lgpd.md` (do lado do CMSaaS) e
 * no inventário de dados deste repositório; não é um campo a preencher sem ler aquilo.
 */
export interface Atribuicao {
  actorRef?: string | null;
  agentKey?: string | null;
  triggerType?: string | null;
}

export class GatewayIndisponivelError extends Error {
  readonly httpStatus: number;
  readonly codigo: string;
  /**
   * O status HTTP CRU do PROVEDOR (401/403/404/429/5xx), quando o CMSaaS conseguiu preservá-lo
   * — distinto de `httpStatus`, que é a resposta do PRÓPRIO CMSaaS (quase sempre 502/504). É o
   * que permite a quem chama (`agent-runtime.ts`) reconstruir a mesma distinção
   * definitivo/transitório que tinha quando falava com o provedor direto, antes desta fase —
   * sem ele, um 401 (credencial errada) e um 500 (provedor fora do ar) chegariam indistintos,
   * os dois como "502 do CMSaaS".
   */
  readonly providerHttpStatus: number | null;
  /** `Retry-After` do provedor, cru (segundos OU data HTTP) — quem interpreta é quem sabe as duas formas (`agent-runtime.ts` já sabia, antes desta fase). */
  readonly providerRetryAfter: string | null;
  constructor(
    message: string,
    httpStatus: number,
    codigo: string,
    providerHttpStatus: number | null = null,
    providerRetryAfter: string | null = null,
  ) {
    super(message);
    this.name = "GatewayIndisponivelError";
    this.httpStatus = httpStatus;
    this.codigo = codigo;
    this.providerHttpStatus = providerHttpStatus;
    this.providerRetryAfter = providerRetryAfter;
  }
}

/**
 * HTTP 409 do proxy: a chave já foi vista (chamada em andamento ou concluída). Repetir não
 * resolve e pode cobrar de novo — é erro DEFINITIVO. `nonRetryable` segue o padrão de
 * `AiNotAllowedError` (activities.ts); quem está dentro de uma Activity converte em
 * `ApplicationFailure` não-retentável.
 */
export class GatewayConflitoDeIdempotenciaError extends GatewayIndisponivelError {
  readonly nonRetryable = true;
  constructor(
    message: string,
    providerHttpStatus: number | null = null,
    providerRetryAfter: string | null = null,
  ) {
    super(message, 409, "idempotency_conflict", providerHttpStatus, providerRetryAfter);
    this.name = "GatewayConflitoDeIdempotenciaError";
  }
}

export type ResultadoDoGateway<T> =
  | { ok: true; dados: T; custoCobradoUsd: number }
  | {
      ok: false;
      motivo: string;
      httpStatus: number;
      codigo: string;
      providerHttpStatus: number | null;
      providerRetryAfter: string | null;
    };

/**
 * Mensagem que uma pessoa consegue ler. O erro cru do provedor — ou pior, um `ECONNREFUSED` —
 * numa tela de CRM não diz a ela nem o que aconteceu nem o que fazer.
 *
 * A distinção que a mensagem faz é a que importa para quem está esperando: "a IA está fora do ar"
 * (passa sozinho, tente de novo) é diferente de "a configuração está errada" (não passa sozinho,
 * chame o administrador).
 */
const SEM_DESVIO =
  "Nada foi enviado a outro destino, e o restante do CRM segue funcionando. Tente novamente em instantes.";

function motivoLegivel(httpStatus: number, codigo: string, mensagemCrua: string): string {
  if (httpStatus === 0)
    return `A IA está indisponível: não foi possível falar com a plataforma da CloudMountain. ${SEM_DESVIO}`;
  if (httpStatus === 401 || httpStatus === 403) {
    return "A IA está indisponível: o CMSaaS recusou a credencial desta instalação. Um administrador precisa verificar a chave em Administração → Subscrição.";
  }
  if (httpStatus === 402 || codigo === "quota_exceeded")
    return "A cota de IA desta instalação foi atingida. Fale com o administrador.";
  if (httpStatus === 409 && !codigo.startsWith("quote_"))
    return "Esta chamada de IA já foi registrada e não será repetida, para não cobrar duas vezes.";
  if (httpStatus === 504 || codigo === "timeout")
    return "A IA demorou mais do que o limite para responder. Tente novamente.";
  if (codigo === "rate_limited")
    return "O provedor de IA atingiu o limite de uso no momento. Tente novamente em instantes.";
  if (codigo === "capability_unsupported")
    return `Esta tarefa não pode ser executada pelo provedor escolhido: ${mensagemCrua}`;
  // Fase 4, keytask K-E2 (ordem do dono, 19/10/2026, e invariante medido no fleet-manager:
  // "tarefa de IA deve mandatoriamente ter provider e model. Se não tem é erro!"): uma tarefa
  // nova nasce SEM par (provider, model) até a curadoria do CMSaaS gravar um, em contrato
  // paralelo a este. Falha FECHADA de propósito — nunca cai num provedor/modelo por padrão —,
  // e a mensagem fica genérica (este módulo é compartilhado por toda chamada de IA do produto,
  // não só a que motivou este código) para não prometer uma causa que `mensagemCrua` talvez não
  // confirme.
  if (codigo === "pair_unresolved")
    return "A IA está indisponível para esta tarefa (nenhum modelo foi configurado ainda para esta instalação). Tente novamente mais tarde.";
  if (httpStatus >= 500)
    return `A IA está indisponível: a plataforma da CloudMountain não conseguiu completar a chamada. ${SEM_DESVIO}`;
  if (httpStatus === 200)
    return `A IA devolveu uma resposta incompleta e ela foi descartada. ${SEM_DESVIO}`;
  return `A IA recusou a chamada: ${mensagemCrua}`;
}

/** O corpo da resposta do proxy — campos conhecidos tipados, o resto (por rota) atrás do índice. */
interface CorpoDaResposta {
  success?: boolean;
  code?: string;
  message?: string;
  billed_cost_usd?: number;
  provider_http_status?: number;
  provider_retry_after?: string;
  [campo: string]: unknown;
}

interface RespostaBruta {
  status: number;
  corpo: CorpoDaResposta;
}

/** Decisão do DIRETOR, 26/12/2026: teto de chamadas de IA por execução, contando as repetições. */
export const LIMITE_DE_CHAMADAS_DE_IA = 10;

export class LimiteDeChamadasDeIaError extends Error {
  constructor() {
    super(
      `Esta execução chegou ao limite de ${LIMITE_DE_CHAMADAS_DE_IA} chamadas de IA e parou. ` +
        "O que já foi processado continua salvo. Para continuar, rode de novo com um pedido menor: " +
        "um assunto por vez, ou o documento dividido em partes.",
    );
    this.name = "LimiteDeChamadasDeIaError";
  }
}

async function postar(
  opts: GatewayOptions,
  caminho: string,
  corpo: unknown,
  chave: string,
  quoteId: string,
): Promise<RespostaBruta> {
  const resposta = await fetch(`${opts.baseUrl}/api/ai-proxy/${caminho}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      "Idempotency-Key": chave,
      "Ai-Quote-Id": quoteId,
    },
    body: JSON.stringify(corpo),
  });
  const texto = await resposta.text();
  let json: CorpoDaResposta;
  try {
    json = JSON.parse(texto) as CorpoDaResposta;
  } catch {
    json = { message: texto.slice(0, 500) };
  }
  return { status: resposta.status, corpo: json };
}

/** Erros de conexão em que o pedido com certeza não chegou a sair. */
const NAO_SAIU = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * Recusa antes de gastar: 4xx (menos 408) e os 409 do teto. O 409 de chave em andamento ou já
 * consumida pode ter cobrado; ele e todo o resto são resolvidos pela consulta por chave.
 */
function recusadaAntesDeGastar({ status, corpo }: RespostaBruta): boolean {
  if (status === 409) return String(corpo.code ?? "").startsWith("quote_");
  return status >= 400 && status < 500 && status !== 408;
}

/** Falha ao gravar o desfecho deixa a reserva aberta (contando), nunca perde a resposta. */
async function registrar(passo: () => Promise<void>): Promise<void> {
  try {
    await passo();
  } catch (erro) {
    console.warn(
      "ai-gateway: o desfecho da reserva de IA não foi gravado; ela segue aberta",
      erro instanceof Error ? erro.message : String(erro),
    );
  }
}

/**
 * Sem resposta confiável: a reserva fica incerta e a chave é consultada. `not_received` só
 * libera quando o CMSaaS respondeu à chamada; numa queda de rede ela ainda pode estar a caminho.
 */
async function resolverSemConfirmacao(
  opts: GatewayOptions,
  reserva: SaldoReservado,
  chave: string,
  respondeu: boolean,
): Promise<void> {
  await registrar(() => reserva.marcarIncerta());
  const d = await consultarDesfecho(opts, chave);
  if (d?.outcome === "charged") await registrar(() => reserva.liquidar(d.chargedUsd, true));
  else if (d?.outcome === "not_charged" || (respondeu && d?.outcome === "not_received"))
    await registrar(() => reserva.cancelar());
}

type Falha = Extract<ResultadoDoGateway<never>, { ok: false }>;

/** Nada foi gasto. Assíncrono lança (recusa não se repete); síncrono devolve legível. */
function recusar(opts: GatewayOptions, recusa: string, motivo: string): Falha {
  if (opts.natureza === "assincrono") throw new RecusaDeSaldoError(motivo, recusa);
  return {
    ok: false,
    motivo,
    httpStatus: 402,
    codigo: recusa,
    providerHttpStatus: null,
    providerRetryAfter: null,
  };
}

function indisponivel(opts: GatewayOptions, httpStatus: number, causa: string): Falha {
  const codigo = httpStatus === 0 ? "network" : `http_${httpStatus}`;
  const motivo = motivoLegivel(httpStatus, codigo, causa);
  if (opts.natureza === "assincrono")
    throw new GatewayIndisponivelError(`${motivo} (causa: ${causa})`, httpStatus, codigo);
  return {
    ok: false,
    motivo,
    httpStatus,
    codigo,
    providerHttpStatus: null,
    providerRetryAfter: null,
  };
}

/** O pedido de teto desta chamada, ou o motivo de ela não poder ser oferecida. */
function montarPedidoDeTeto(
  caminho: OperacaoDeIa,
  corpo: Record<string, unknown>,
): PedidoDeTeto | { recusa: string; motivo: string } {
  const taskType = String(corpo.task_type);
  const perfil = perfilDaTarefa(taskType);
  const { arquivoSemTeto, ...medida } = medirPedido(caminho, corpo);
  if (arquivoSemTeto)
    return {
      recusa: "arquivo_sem_teto",
      motivo:
        "A IA paga não lê este tipo de arquivo (PDF não tem custo máximo). Envie o texto ou as páginas como imagem.",
    };
  if (
    (medida.input_bytes ?? 0) > perfil.maxEntradaBytes ||
    (medida.audio_bytes ?? 0) > (perfil.maxAudioBytes ?? Number.MAX_SAFE_INTEGER) ||
    (medida.images ?? 0) > (perfil.maxImagens ?? 20)
  )
    return {
      recusa: "entrada_grande",
      motivo:
        "O conteúdo é maior que o máximo desta ação de IA e não foi enviado. Peça um trecho menor ou divida o documento.",
    };
  return {
    operation: caminho,
    task_type: taskType,
    ...(typeof corpo.provider === "string" ? { provider: corpo.provider } : {}),
    ...(typeof corpo.model === "string" ? { model: corpo.model } : {}),
    ...medida,
    ...(perfil.maxSaida ? { max_output_tokens: perfil.maxSaida } : {}),
  };
}

/**
 * O ponto onde D16 acontece, e o único lugar do produto que decide o que fazer quando a IA não
 * responde. Ordem: teto, reserva pelo teto, chamada com chave e teto, liquidação pelo cobrado.
 */
async function chamar<T>(
  opts: GatewayOptions,
  caminho: OperacaoDeIa,
  corpo: Record<string, unknown>,
  extrair: (c: CorpoDaResposta) => T,
): Promise<ResultadoDoGateway<T>> {
  // O limite não é falha de rede.
  await opts.antesDeChamar?.();
  const barrada = await opts.reservarSaldo.conferir?.();
  if (barrada) return recusar(opts, barrada.recusa, barrada.motivo);
  const pedido = montarPedidoDeTeto(caminho, corpo);
  if ("recusa" in pedido) return recusar(opts, pedido.recusa, pedido.motivo);
  const chaveDaChamada = opts.idempotencyKey ?? randomUUID();

  // Duas voltas: a segunda só quando o teto venceu entre o pedido e a chamada.
  for (let volta = 1; ; volta += 1) {
    const teto = await pedirTeto(opts, pedido);
    if (teto.tipo === "recusa") return recusar(opts, teto.codigo, teto.motivo);
    if (teto.tipo === "indisponivel") return indisponivel(opts, teto.httpStatus, teto.motivo);
    const reserva = await opts.reservarSaldo({
      taskType: pedido.task_type,
      chave: chaveDaChamada,
      tetoUsd: teto.teto.maxUsd,
      quoteId: teto.teto.quoteId,
      ptax: teto.teto.ptax,
      consultar: (c) => consultarDesfecho(opts, c),
    });
    if ("recusa" in reserva) return recusar(opts, reserva.recusa, reserva.motivo);
    const chave = reserva.chave ?? chaveDaChamada;

    let resposta: RespostaBruta;
    try {
      resposta = await postar(opts, caminho, corpo, chave, teto.teto.quoteId);
    } catch (erro) {
      const causa = (erro as { cause?: { code?: string } }).cause?.code;
      if (causa && NAO_SAIU.has(causa)) await registrar(() => reserva.cancelar());
      else await resolverSemConfirmacao(opts, reserva, chave, false);
      return indisponivel(opts, 0, erro instanceof Error ? erro.message : String(erro));
    }

    if (resposta.status === 200 && resposta.corpo?.success === true) {
      const custo = Number(resposta.corpo.billed_cost_usd ?? 0);
      if (Number.isFinite(custo) && custo >= 0) await registrar(() => reserva.liquidar(custo));
      else await resolverSemConfirmacao(opts, reserva, chave, true);
      return { ok: true, dados: extrair(resposta.corpo), custoCobradoUsd: custo };
    }

    if (recusadaAntesDeGastar(resposta) && !reserva.reenvio) {
      await registrar(() => reserva.cancelar());
      if (volta === 1 && resposta.corpo?.code === "quote_expired") continue;
    } else {
      await resolverSemConfirmacao(opts, reserva, chave, true);
    }

    const codigo = String(resposta.corpo?.code ?? `http_${resposta.status}`);
    const motivo = motivoLegivel(
      resposta.status,
      codigo,
      String(resposta.corpo?.message ?? `HTTP ${resposta.status}`),
    );
    const providerHttpStatus =
      typeof resposta.corpo?.provider_http_status === "number"
        ? resposta.corpo.provider_http_status
        : null;
    const providerRetryAfter =
      typeof resposta.corpo?.provider_retry_after === "string"
        ? resposta.corpo.provider_retry_after
        : null;
    if (opts.natureza === "assincrono" && resposta.status === 409 && !codigo.startsWith("quote_"))
      throw new GatewayConflitoDeIdempotenciaError(motivo, providerHttpStatus, providerRetryAfter);
    if (opts.natureza === "assincrono")
      throw new GatewayIndisponivelError(
        motivo,
        resposta.status,
        codigo,
        providerHttpStatus,
        providerRetryAfter,
      );
    return {
      ok: false,
      motivo,
      httpStatus: resposta.status,
      codigo,
      providerHttpStatus,
      providerRetryAfter,
    };
  }
}

function corpoComAtribuicao(
  base: Record<string, unknown>,
  atribuicao?: Atribuicao,
): Record<string, unknown> {
  // Campo ausente e campo nulo são a mesma coisa para o CMSaaS (os três são opcionais lá), mas
  // omitir mantém o corpo legível no log de rede — e um `"actor_ref": null` num payload sugere
  // que alguém tentou preencher e não conseguiu, que é outra história.
  const saida = { ...base };
  if (atribuicao?.actorRef) saida.actor_ref = atribuicao.actorRef;
  if (atribuicao?.agentKey) saida.agent_key = atribuicao.agentKey;
  if (atribuicao?.triggerType) saida.trigger_type = atribuicao.triggerType;
  return saida;
}

export interface ChatResultado {
  /** A resposta NATIVA do provedor, no formato que o chamador já sabe ler — não tipada aqui de
   * propósito: os dois formatos de fio (OpenAI/Anthropic) são diferentes, e quem lê já
   * sabe qual está lendo. */
  providerResponse: unknown;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

/**
 * Uma conversa com ferramentas, no formato de fio NATIVO do provedor — passthrough puro
 * (`server/utils/aiProxyChat.ts`, do lado do CMSaaS, não traduz nada).
 *
 * ETAPA 3C (doc 20): o laço de tool-calling dos 10 agentes (`infra/temporal/src/ai/
 * agent-runtime.ts`) saiu deste caminho e passou a usar `chatComFerramentasViaGateway`
 * (abaixo), que fala o contrato AGNÓSTICO de `generate-text` — é o CMSaaS que traduz para o
 * dialeto do provedor real, não mais este arquivo. Esta função fica como o que sempre foi,
 * passthrough de corpo nativo, para quem precisar falar diretamente o protocolo de um
 * provedor específico; hoje nenhum chamador deste pacote usa.
 */
export async function chatViaGateway(
  opts: GatewayOptions,
  entrada: { taskType: string; provider: string; model: string; body: Record<string, unknown> },
  atribuicao?: Atribuicao,
): Promise<ResultadoDoGateway<ChatResultado>> {
  return chamar(
    opts,
    "chat",
    corpoComAtribuicao(
      {
        task_type: entrada.taskType,
        provider: entrada.provider,
        model: entrada.model,
        body: entrada.body,
      },
      atribuicao,
    ),
    (c) => ({
      providerResponse: c.provider_response,
      inputTokens: Number(c.input_tokens ?? 0),
      outputTokens: Number(c.output_tokens ?? 0),
      cachedInputTokens: Number(c.cached_input_tokens ?? 0),
    }),
  );
}

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMensagem {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface ChatFerramenta {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatComFerramentasResultado {
  text: string;
  toolCalls: ChatToolCall[];
  inputTokens: number;
  outputTokens: number;
}

/**
 * Uma conversa com ferramentas — o laço de tool-calling dos 10 agentes (ETAPA 3C, doc 20).
 *
 * Vai por `generate-text` (`ProxyRequestSchema`/`handleProxyCall`, modo "text", do lado do
 * CMSaaS), não por `chat`: o corpo é o contrato AGNÓSTICO — `messages[]`/`tools` no formato
 * canônico (tool_calls com `arguments` já OBJETO, nunca string serializada; tools como
 * `{name, description, parameters}`, sem o envelope `{type:"function", function:{...}}` da
 * OpenAI). Por padrão, **sem `provider`/`model`**: é o CMSaaS quem decide, por `task_type`, qual
 * par (provedor, modelo) atende — curado nos 9 agentes com fallback, o mesmo que sustenta a
 * remoção do laço `AI_PROVIDERS` do lado do CMCRM. Nunca mandar `tool_choice`/
 * `parallel_tool_calls`/`cache_control` aqui: são decisão do CMSaaS, fixados por ele.
 *
 * Esta função NÃO aceita `provider`/`model` (CM2, 30/11/2026, decisão do dono: "quem deve definir o
 * modelo é o CMSaaS, produto não define modelo"). O override por organização
 * (`organizations.ai_model_overrides`) deixou de ser repassado; a coluna permanece sem uso.
 *
 * A tradução para o dialeto real (OpenAI Chat Completions, Anthropic Messages, ou outro) sai
 * deste pacote — `callOpenAi`/`callAnthropic` em `agent-runtime.ts` existiam exatamente para
 * essa tradução e saem com esta fase. Quem chama só conhece o formato canônico `ChatMensagem`.
 */
export async function chatComFerramentasViaGateway(
  opts: GatewayOptions,
  entrada: {
    taskType: string;
    messages: ChatMensagem[];
    tools: ChatFerramenta[];
  },
  atribuicao?: Atribuicao,
): Promise<ResultadoDoGateway<ChatComFerramentasResultado>> {
  return chamar(
    opts,
    "generate-text",
    corpoComAtribuicao(
      {
        task_type: entrada.taskType,
        messages: entrada.messages,
        tools: entrada.tools,
      },
      atribuicao,
    ),
    (c) => ({
      text: String(c.text ?? ""),
      toolCalls: Array.isArray(c.tool_calls) ? (c.tool_calls as ChatToolCall[]) : [],
      inputTokens: Number(c.input_tokens ?? 0),
      outputTokens: Number(c.output_tokens ?? 0),
    }),
  );
}

export interface TextoResultado {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/** Uma pergunta e uma resposta. `json: true` exige objeto JSON de volta (briefing, OCR). */
export async function gerarTextoViaGateway(
  opts: GatewayOptions,
  entrada: {
    taskType: string;
    provider?: string;
    model?: string;
    prompt: string;
    json?: boolean;
    files?: { mimeType: string; base64Data: string }[];
    /**
     * Fase 5 (P5-2A) — Structured Outputs nativo do proxy em `generate-json` (schema ESTRITO,
     * não só "devolva um JSON qualquer"). Só faz sentido com `json: true`; o proxy ignora o
     * campo em `generate-text`.
     */
    schema?: { name: string; schema: Record<string, unknown>; strict?: boolean };
  },
  atribuicao?: Atribuicao,
): Promise<ResultadoDoGateway<TextoResultado>> {
  return chamar(
    opts,
    entrada.json ? "generate-json" : "generate-text",
    corpoComAtribuicao(
      {
        task_type: entrada.taskType,
        provider: entrada.provider,
        model: entrada.model,
        prompt: entrada.prompt,
        ...(entrada.files?.length
          ? {
              files: entrada.files.map((f) => ({
                mime_type: f.mimeType,
                base64_data: f.base64Data,
              })),
            }
          : {}),
        ...(entrada.schema ? { schema: entrada.schema } : {}),
      },
      atribuicao,
    ),
    (c) => ({
      text: String(c.text ?? ""),
      inputTokens: Number(c.input_tokens ?? 0),
      outputTokens: Number(c.output_tokens ?? 0),
    }),
  );
}

export interface TranscricaoResultado {
  text: string;
  audioSeconds: number;
}

/**
 * Transcrição de áudio. Rota que não existia no proxy até esta fase (D18) — o endpoint do
 * provedor é outro (`/v1/audio/transcriptions`), e nenhuma das três rotas de chat sabia falar
 * com ele.
 */
export async function transcreverViaGateway(
  opts: GatewayOptions,
  entrada: {
    taskType: string;
    provider?: string;
    model?: string;
    mimeType: string;
    base64Data: string;
    durationSeconds?: number;
  },
  atribuicao?: Atribuicao,
): Promise<ResultadoDoGateway<TranscricaoResultado>> {
  return chamar(
    opts,
    "transcribe-audio",
    corpoComAtribuicao(
      {
        task_type: entrada.taskType,
        provider: entrada.provider,
        model: entrada.model,
        audio: { mime_type: entrada.mimeType, base64_data: entrada.base64Data },
        ...(entrada.durationSeconds ? { duration_seconds: entrada.durationSeconds } : {}),
      },
      atribuicao,
    ),
    (c) => ({ text: String(c.text ?? ""), audioSeconds: Number(c.audio_seconds ?? 0) }),
  );
}

export interface EmbeddingResultado {
  vectors: number[][];
  inputTokens: number;
}

/**
 * Embeddings. A outra rota que não existia (D18): o endpoint devolve um VETOR, e `generate-text`
 * não tem como devolver `number[][]`.
 *
 * A ordem dos vetores é a ordem dos textos — contrato, não coincidência: quem chama associa cada
 * vetor ao seu trecho por índice, e um vetor no trecho errado não quebra nada de forma visível,
 * só devolve a busca errada para sempre.
 */
export async function gerarEmbeddingsViaGateway(
  opts: GatewayOptions,
  entrada: { taskType: string; provider?: string; model?: string; texts: string[] },
  atribuicao?: Atribuicao,
): Promise<ResultadoDoGateway<EmbeddingResultado>> {
  if (entrada.texts.length === 0)
    return { ok: true, dados: { vectors: [], inputTokens: 0 }, custoCobradoUsd: 0 };
  return chamar(
    opts,
    "embed-text",
    corpoComAtribuicao(
      {
        task_type: entrada.taskType,
        provider: entrada.provider,
        model: entrada.model,
        texts: entrada.texts,
      },
      atribuicao,
    ),
    (c) => ({ vectors: (c.vectors ?? []) as number[][], inputTokens: Number(c.input_tokens ?? 0) }),
  );
}
