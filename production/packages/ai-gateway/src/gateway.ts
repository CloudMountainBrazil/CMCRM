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
// ## D17 (dono, 05/12/2026) SUBSTITUI a D16 acima — SÓ no fallback offline
//
// A frase "nenhum cai na chave própria" (D16, 19/10/2026) vale para tudo o que não for o IAcache.
// A D17 abre UMA exceção, e só ela: quando o ai-proxy do CMSaaS não responde (status 0 ou 5xx —
// NUNCA 4xx, que é recusa de política), o produto chama o provedor DIRETO com a chave própria da
// INSTALAÇÃO, entregue cifrada no envelope `offline-config` (válido por 72 h, assinado pelo
// CMSaaS, só abre com a privada X25519 desta instalação). O que mantém a governança de pé:
//  - falha FECHADO fora da validade do envelope, sem saldo do teto (faturado) ou sem equivalente
//    offline da capacidade (`offline_capability_unsupported`: transcrição, embedding, arquivo...);
//  - todo uso vai ao outbox (`off:`+uuid) e ao CMSaaS em lote (`usage-batch`) — a tela dele não
//    mente, só atrasa; a parada em 72 h limita quanto pode gastar sem prestar contas;
//  - o texto do provedor nunca vai ao CMSaaS e a chave nunca entra em log.
// Implementação do provedor: `offline.ts`. Desenho: `docs/tecnico` (IAcache).

import { createHash, randomUUID } from "node:crypto";
import {
  ErroDoProvedorDireto,
  chamarProvedorDireto,
  custoFaturadoEstimado,
  custoMaximoEstimado,
  modeloParaTarefa,
  type OfflineFallback,
  type PedidoDireto,
  type RespostaDireta,
} from "./offline.js";

/** Onde a chamada nasce, e portanto o que fazer quando ela falha. Ver D16 acima. */
export type NaturezaDaChamada = "sincrono" | "assincrono";

export interface GatewayOptions {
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
  /**
   * D17 (IAcache): fallback direto ao provedor. Ausente = comportamento D16 puro. Montado por
   * quem resolve as opções (`opcoesDoGateway`), que já verificou `expires_at`; o gateway confere
   * de novo no instante da chamada.
   */
  offline?: OfflineFallback;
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
  | { ok: true; dados: T; custoCobradoUsd: number; origem?: "offline"; offlineItemId?: string }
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
function motivoLegivel(httpStatus: number, codigo: string, mensagemCrua: string): string {
  if (httpStatus === 0)
    return "A IA está indisponível: não foi possível falar com o CMSaaS. Tente novamente em instantes.";
  if (httpStatus === 401 || httpStatus === 403) {
    return "A IA está indisponível: o CMSaaS recusou a credencial desta instalação. Um administrador precisa verificar a chave em Administração → Subscrição.";
  }
  if (httpStatus === 402 || codigo === "quota_exceeded")
    return "A cota de IA desta instalação foi atingida. Fale com o administrador.";
  if (httpStatus === 409)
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
    return "A IA está indisponível: o CMSaaS não conseguiu completar a chamada. Tente novamente em instantes.";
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

async function postar(
  opts: GatewayOptions,
  caminho: string,
  corpo: unknown,
): Promise<RespostaBruta> {
  const resposta = await fetch(`${opts.baseUrl}/api/ai-proxy/${caminho}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      "Idempotency-Key": opts.idempotencyKey ?? randomUUID(),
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

/**
 * O ponto onde D16 acontece, e o único lugar do produto que decide o que fazer quando a IA não
 * responde.
 *
 * Uma falha de rede é indistinguível, do lado de cá, de um CMSaaS fora do ar — e as duas têm o
 * mesmo desfecho, por isso caem no mesmo ramo com `httpStatus: 0`.
 */
async function chamar<T>(
  opts: GatewayOptions,
  caminho: string,
  corpo: unknown,
  extrair: (c: CorpoDaResposta) => T,
  direto?: DiretoDaChamada<T>,
): Promise<ResultadoDoGateway<T>> {
  let resposta: RespostaBruta;
  try {
    resposta = await postar(opts, caminho, corpo);
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    const viaOffline = await tentarOffline(opts, direto);
    if (viaOffline) return desfecho(opts, viaOffline);
    const motivo = motivoLegivel(0, "network", mensagem);
    // Assíncrono: propaga, e o retry do Temporal cuida. A mensagem carrega a causa real para que
    // o histórico do workflow não guarde um "Activity failed" sem explicação.
    if (opts.natureza === "assincrono")
      throw new GatewayIndisponivelError(
        `${motivo} (causa: ${mensagem})`,
        0,
        "network",
        null,
        null,
      );
    return {
      ok: false,
      motivo,
      httpStatus: 0,
      codigo: "network",
      providerHttpStatus: null,
      providerRetryAfter: null,
    };
  }

  if (resposta.status === 200 && resposta.corpo?.success === true) {
    return {
      ok: true,
      dados: extrair(resposta.corpo),
      custoCobradoUsd: Number(resposta.corpo.billed_cost_usd ?? 0),
    };
  }

  // D17: só 5xx (o status 0 já foi tratado no catch). 4xx é recusa do CMSaaS e NUNCA cai na chave própria.
  if (resposta.status >= 500) {
    const viaOffline = await tentarOffline(opts, direto);
    if (viaOffline) return desfecho(opts, viaOffline);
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
  if (opts.natureza === "assincrono" && resposta.status === 409)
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

/** O que `chamar` precisa para tentar o caminho direto: o pedido normalizado, a atribuição e como ler a saída. */
interface DiretoDaChamada<T> {
  pedido: PedidoDireto;
  atribuicao?: Atribuicao;
  extrair: (r: RespostaDireta) => T;
}

function falhaOffline<T>(
  codigo: string,
  httpStatus: number,
  motivo: string,
  providerHttpStatus: number | null = null,
  providerRetryAfter: string | null = null,
): ResultadoDoGateway<T> {
  return { ok: false, motivo, httpStatus, codigo, providerHttpStatus, providerRetryAfter };
}

/** Falha de resultado vira exceção no assíncrono (o retry do Temporal decide), igual ao caminho do proxy. */
function desfecho<T>(opts: GatewayOptions, r: ResultadoDoGateway<T>): ResultadoDoGateway<T> {
  if (!r.ok && opts.natureza === "assincrono")
    throw new GatewayIndisponivelError(
      r.motivo,
      r.httpStatus,
      r.codigo,
      r.providerHttpStatus,
      r.providerRetryAfter,
    );
  return r;
}

const SEM_EQUIVALENTE = (taskType: string, motivo: string) => ({
  pedido: { tipo: "nao_suportado", taskType, motivo } as PedidoDireto,
  extrair: (): never => {
    throw new Error("inalcançável");
  },
});

/**
 * D17 — o ÚNICO ponto em que o produto usa a chave própria. Devolve `null` quando não há
 * envelope utilizável (aí vale o desfecho D16 do proxy, inalterado); devolve resultado — sucesso
 * ou falha FECHADA com código próprio — quando há. Falha fechado:
 *  - vencido (`expires_at`): `null` (tratado como se não houvesse envelope);
 *  - capacidade sem equivalente offline: `offline_capability_unsupported`;
 *  - saldo do teto insuficiente: `offline_budget_exhausted`.
 */
async function liberarSemFalhar(off: OfflineFallback, usd: number): Promise<void> {
  try {
    await off.liberarTeto(usd);
  } catch {
    // Reserva presa só encurta o teto (conservador) e some quando o próximo envelope é aplicado.
  }
}

async function tentarOffline<T>(
  opts: GatewayOptions,
  direto?: DiretoDaChamada<T>,
): Promise<ResultadoDoGateway<T> | null> {
  const off = opts.offline;
  if (!off || !direto) return null;
  const agora = (off.agora ?? (() => new Date()))();
  if (agora.getTime() >= off.config.expiresAt.getTime()) return null;
  const pedido = direto.pedido;
  if (pedido.tipo === "nao_suportado") {
    return falhaOffline(
      "offline_capability_unsupported",
      503,
      `A IA está indisponível e esta tarefa não tem equivalente no modo offline (${pedido.motivo}). Tente novamente em instantes.`,
    );
  }
  // Reserva ATÔMICA do teto antes de chamar o provedor (não "lê o saldo, chama, grava").
  const { provider, model } = modeloParaTarefa(off.config, pedido.taskType);
  const reserva = custoMaximoEstimado(
    off.config.prices,
    provider,
    JSON.stringify(pedido.tipo === "texto" ? pedido.prompt : [pedido.messages, pedido.tools])
      .length,
  );
  if (!(await off.reservarTeto(reserva))) {
    return falhaOffline(
      "offline_budget_exhausted",
      503,
      "A IA está indisponível e o teto mensal do modo offline foi atingido. Tente novamente quando o CMSaaS voltar.",
    );
  }
  const inicio = Date.now();
  let r: RespostaDireta;
  try {
    r = await chamarProvedorDireto(off, pedido);
  } catch (erro) {
    await liberarSemFalhar(off, reserva);
    if (erro instanceof ErroDoProvedorDireto)
      return falhaOffline(
        erro.codigo,
        erro.httpStatus === 0 ? 503 : erro.httpStatus,
        `A IA está indisponível e o provedor direto também falhou: ${erro.message}`,
        erro.providerHttpStatus,
        erro.providerRetryAfter,
      );
    return falhaOffline("offline_error", 503, "A IA está indisponível e o modo offline falhou.");
  }
  const itemId = `off:${randomUUID()}`;
  const custo = custoFaturadoEstimado(off.config.prices, {
    input: r.inputTokens,
    output: r.outputTokens,
    cacheRead: r.cacheReadTokens,
    cacheWrite: r.cacheWriteTokens,
  });
  // Registro ANTES de entregar: se não gravar, o uso não pode ser entregue (não se gasta sem prestar contas).
  try {
    await off.registrarUso(
      {
        itemId,
        occurredAt: new Date(inicio).toISOString(),
        offlineConfigVersion: off.config.version,
        taskType: pedido.taskType,
        provider,
        model,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        cacheReadTokens: r.cacheReadTokens,
        cacheWriteTokens: r.cacheWriteTokens,
        durationMs: Date.now() - inicio,
        status: "ok",
        actorRef: direto.atribuicao?.actorRef ?? null,
        agentKey: direto.atribuicao?.agentKey ?? null,
        triggerType: direto.atribuicao?.triggerType ?? null,
        estimatedBilledUsd: custo,
      },
      reserva,
    );
  } catch {
    await liberarSemFalhar(off, reserva);
    return falhaOffline(
      "offline_outbox_failed",
      503,
      "A IA respondeu no modo offline, mas o uso não pôde ser registrado; a resposta foi descartada.",
    );
  }
  return {
    ok: true,
    dados: direto.extrair(r),
    custoCobradoUsd: custo,
    origem: "offline",
    offlineItemId: itemId,
  };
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
    SEM_EQUIVALENTE(entrada.taskType, "chat nativo do provedor"),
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
    {
      pedido: {
        tipo: "ferramentas",
        taskType: entrada.taskType,
        messages: entrada.messages,
        tools: entrada.tools,
      },
      atribuicao,
      extrair: (r) => ({
        text: r.text,
        toolCalls: r.toolCalls,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
      }),
    },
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
    {
      pedido: entrada.files?.length
        ? { tipo: "nao_suportado", taskType: entrada.taskType, motivo: "arquivo anexo" }
        : {
            tipo: "texto",
            taskType: entrada.taskType,
            prompt: entrada.prompt,
            json: entrada.json === true,
            ...(entrada.schema ? { schema: entrada.schema } : {}),
          },
      atribuicao,
      extrair: (r) => ({ text: r.text, inputTokens: r.inputTokens, outputTokens: r.outputTokens }),
    },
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
    SEM_EQUIVALENTE(entrada.taskType, "transcrição de áudio"),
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
    SEM_EQUIVALENTE(entrada.taskType, "embeddings"),
  );
}
