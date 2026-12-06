// IAcache (D17, 05/12/2026) — chamada DIRETA ao provedor quando o ai-proxy do CMSaaS não responde.
//
// Só `fetch`, sem SDK de provedor (desenho-iacache-keyset.md §2). Este arquivo não conhece banco
// nem criptografia: recebe a configuração já aberta e validada (`OfflineAtivo`) e um registrador
// de uso. Quem decide SE entra aqui é `chamar` em gateway.ts (status 0 ou 5xx, nunca 4xx).

import { request as httpsRequest, type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";

export interface UsoOffline {
  /** "off:"+uuid — gerado AQUI, nunca reaproveita a Idempotency-Key da tentativa ao proxy. */
  itemId: string;
  occurredAt: string;
  offlineConfigVersion: number;
  taskType: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
  status: "ok";
  actorRef: string | null;
  agentKey: string | null;
  triggerType: string | null;
  estimatedBilledUsd: number;
}

export interface PrecosPor1M {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

/** A configuração offline já aberta, verificada e ainda dentro da validade quando foi montada. */
export interface OfflineAtivo {
  version: number;
  expiresAt: Date;
  provider: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  taskModels: Array<{ task_type: string; model: string; provider?: string }>;
  prices: PrecosPor1M;
}

export interface OfflineFallback {
  config: OfflineAtivo;
  /**
   * RESERVA ATÔMICA do teto (valor FATURADO: orçamento − faturado na emissão − estimado offline já
   * feito − reservas em voo): soma `usd` ao acumulado SE couber, numa única instrução. false = não
   * cabe (teto atingido). Substitui o "lê o saldo e depois grava", que deixava N chamadas
   * concorrentes passarem juntas pelo mesmo saldo.
   */
  reservarTeto: (usd: number) => Promise<boolean>;
  /** Devolve uma reserva que não virou uso (provedor falhou, outbox falhou). */
  liberarTeto: (usd: number) => Promise<void>;
  /** Grava o uso no outbox ANTES de a resposta ser entregue e troca a reserva (`reservadoUsd`) pelo custo real, na MESMA transação. */
  registrarUso: (uso: UsoOffline, reservadoUsd: number) => Promise<void>;
  agora?: () => Date;
  fetchImpl?: typeof fetch;
  /**
   * Resolve o host do provedor CUSTOMIZADO UMA vez e devolve o IP público verificado (recusa rede
   * interna/reservada; lança se não resolver). Ausente = provedor customizado recusado (falha fechado).
   * Quem monta o fallback injeta `resolvePublicHost` de `integrations-security`.
   */
  resolverHost?: (hostname: string) => Promise<string>;
  /** Só testes: o `https.request` usado pelo fetch de IP fixado. */
  requestImpl?: typeof httpsRequest;
  /** Teto de tempo do provedor, ms (padrão 120 s). */
  timeoutMs?: number;
}

export type MensagemDireta = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  tool_call_id?: string;
};
export type FerramentaDireta = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type PedidoDireto =
  | {
      tipo: "texto";
      taskType: string;
      prompt: string;
      json: boolean;
      schema?: { name: string; schema: Record<string, unknown>; strict?: boolean };
    }
  | { tipo: "ferramentas"; taskType: string; messages: MensagemDireta[]; tools: FerramentaDireta[] }
  | { tipo: "nao_suportado"; taskType: string; motivo: string };

export interface RespostaDireta {
  text: string;
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  provider: string;
  model: string;
}

/** Erro do caminho direto: carrega o status do provedor, nunca o texto dele nem a chave. */
export class ErroDoProvedorDireto extends Error {
  constructor(
    readonly codigo: string,
    readonly httpStatus: number,
    readonly providerHttpStatus: number | null,
    readonly providerRetryAfter: string | null,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = "ErroDoProvedorDireto";
  }
}

const URL_OFICIAL: Record<string, string> = {
  openai: "https://api.openai.com",
  anthropic: "https://api.anthropic.com",
};
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_TOKENS_ANTHROPIC = 8192;

/** openai/anthropic usam URL oficial FIXA (o `base_url` do envelope só vale para o provedor customizado). */
export function baseUrlDoProvedor(provider: string, baseUrl: string): string {
  const fixa = URL_OFICIAL[provider];
  let url = fixa ?? baseUrl;
  while (url.endsWith("/")) url = url.slice(0, -1); // sem regex: tempo linear
  if (!url.startsWith("https://"))
    throw new ErroDoProvedorDireto(
      "offline_base_url_invalida",
      503,
      null,
      null,
      "base_url do provedor não é HTTPS",
    );
  return url;
}

export function modeloParaTarefa(
  cfg: OfflineAtivo,
  taskType: string,
): { provider: string; model: string } {
  const t = cfg.taskModels.find((x) => x.task_type === taskType);
  return { provider: t?.provider ?? cfg.provider, model: t?.model ?? cfg.model };
}

export function custoFaturadoEstimado(
  p: PrecosPor1M,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  // `input` do provedor inclui o cache lido (OpenAI) — cobra o cache pelo preço dele e o resto pelo cheio.
  const novos = Math.max(0, u.input - u.cacheRead);
  const usd =
    (novos * p.input +
      u.output * p.output +
      u.cacheRead * p.cache_read +
      u.cacheWrite * p.cache_write) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}

async function postarJson(
  f: typeof fetch,
  url: string,
  headers: Record<string, string>,
  corpo: unknown,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  let resp: Response;
  try {
    resp = await f(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(corpo),
      // Nunca segue redirect: a chave do provedor vai no cabeçalho, e um 3xx a levaria a outro host.
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // Sem a mensagem crua: pode citar URL/cabeçalho. A chave nunca entra em erro nem em log.
    throw new ErroDoProvedorDireto(
      "network",
      0,
      null,
      null,
      "falha de rede ao falar com o provedor",
    );
  }
  const status = resp.status;
  if (status < 200 || status >= 300) {
    // O corpo do provedor NÃO é lido para dentro do erro (A-F4-005): só o status e o Retry-After.
    throw new ErroDoProvedorDireto(
      `provider_http_${status}`,
      status >= 500 ? 502 : status,
      status,
      resp.headers.get("retry-after"),
      `o provedor respondeu HTTP ${status}`,
    );
  }
  try {
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    throw new ErroDoProvedorDireto(
      "provider_bad_response",
      502,
      status,
      null,
      "resposta do provedor não é JSON",
    );
  }
}

function objeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
}
function numero(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

// ---- OpenAI / compatível ------------------------------------------------------------------

function mensagensOpenAi(msgs: MensagemDireta[]): unknown[] {
  return msgs.map((m) => {
    if (m.role === "tool")
      return { role: "tool", tool_call_id: m.tool_call_id, content: m.content ?? "" };
    if (m.role === "assistant" && m.tool_calls?.length) {
      return {
        role: "assistant",
        content: m.content,
        tool_calls: m.tool_calls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.arguments) },
        })),
      };
    }
    return { role: m.role, content: m.content ?? "" };
  });
}

async function chamarOpenAi(
  cfg: OfflineAtivo,
  base: string,
  model: string,
  pedido: Exclude<PedidoDireto, { tipo: "nao_suportado" }>,
  f: typeof fetch,
  timeoutMs: number,
): Promise<Omit<RespostaDireta, "provider" | "model">> {
  const corpo: Record<string, unknown> =
    pedido.tipo === "texto"
      ? { model, messages: [{ role: "user", content: pedido.prompt }] }
      : {
          model,
          messages: mensagensOpenAi(pedido.messages),
          ...(pedido.tools.length
            ? {
                tools: pedido.tools.map((t) => ({
                  type: "function",
                  function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
              }
            : {}),
        };
  if (pedido.tipo === "texto" && pedido.json) {
    corpo.response_format = pedido.schema
      ? {
          type: "json_schema",
          json_schema: {
            name: pedido.schema.name,
            schema: pedido.schema.schema,
            strict: pedido.schema.strict ?? true,
          },
        }
      : { type: "json_object" };
  }
  const r = await postarJson(
    f,
    `${base}/v1/chat/completions`,
    { Authorization: `Bearer ${cfg.apiKey}` },
    corpo,
    timeoutMs,
  );
  const escolha = objeto(Array.isArray(r.choices) ? r.choices[0] : undefined);
  if (escolha.finish_reason === "length")
    throw new ErroDoProvedorDireto(
      "output_truncated",
      502,
      null,
      null,
      "a resposta do provedor foi cortada (limite de tokens)",
    );
  const msg = objeto(escolha.message);
  const toolCalls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((t) => {
    const tc = objeto(t);
    const fn = objeto(tc.function);
    try {
      return {
        id: String(tc.id ?? ""),
        name: String(fn.name ?? ""),
        arguments: objeto(JSON.parse(String(fn.arguments ?? "{}"))),
      };
    } catch {
      throw new ErroDoProvedorDireto(
        "provider_bad_response",
        502,
        null,
        null,
        "argumentos de ferramenta inválidos",
      );
    }
  });
  const u = objeto(r.usage);
  return {
    text: typeof msg.content === "string" ? msg.content : "",
    toolCalls,
    inputTokens: numero(u.prompt_tokens),
    outputTokens: numero(u.completion_tokens),
    cacheReadTokens: numero(objeto(u.prompt_tokens_details).cached_tokens),
    cacheWriteTokens: 0,
  };
}

// ---- Anthropic ----------------------------------------------------------------------------

function mensagensAnthropic(msgs: MensagemDireta[]): { system: string; messages: unknown[] } {
  const system = msgs
    .filter((m) => m.role === "system")
    .map((m) => m.content ?? "")
    .join("\n\n");
  const saida: Array<{ role: "user" | "assistant"; content: unknown[] }> = [];
  const empurrar = (role: "user" | "assistant", bloco: unknown) => {
    const ultimo = saida[saida.length - 1];
    if (ultimo && ultimo.role === role) ultimo.content.push(bloco);
    else saida.push({ role, content: [bloco] });
  };
  for (const m of msgs) {
    if (m.role === "system") continue;
    if (m.role === "tool")
      empurrar("user", {
        type: "tool_result",
        tool_use_id: m.tool_call_id,
        content: m.content ?? "",
      });
    else if (m.role === "user") empurrar("user", { type: "text", text: m.content ?? "" });
    else {
      if (m.content) empurrar("assistant", { type: "text", text: m.content });
      for (const t of m.tool_calls ?? [])
        empurrar("assistant", { type: "tool_use", id: t.id, name: t.name, input: t.arguments });
    }
  }
  return { system, messages: saida };
}

async function chamarAnthropic(
  cfg: OfflineAtivo,
  base: string,
  model: string,
  pedido: Exclude<PedidoDireto, { tipo: "nao_suportado" }>,
  f: typeof fetch,
  timeoutMs: number,
): Promise<Omit<RespostaDireta, "provider" | "model">> {
  const corpo: Record<string, unknown> = { model, max_tokens: MAX_TOKENS_ANTHROPIC };
  if (pedido.tipo === "texto") {
    corpo.messages = [{ role: "user", content: pedido.prompt }];
    if (pedido.json && pedido.schema)
      corpo.output_config = { format: { type: "json_schema", schema: pedido.schema.schema } };
  } else {
    const { system, messages } = mensagensAnthropic(pedido.messages);
    if (system) corpo.system = system;
    corpo.messages = messages;
    if (pedido.tools.length)
      corpo.tools = pedido.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
  }
  const r = await postarJson(
    f,
    `${base}/v1/messages`,
    { "x-api-key": cfg.apiKey, "anthropic-version": ANTHROPIC_VERSION },
    corpo,
    timeoutMs,
  );
  if (r.stop_reason === "max_tokens")
    throw new ErroDoProvedorDireto(
      "output_truncated",
      502,
      null,
      null,
      "a resposta do provedor foi cortada (limite de tokens)",
    );
  const blocos = (Array.isArray(r.content) ? r.content : []).map(objeto);
  const u = objeto(r.usage);
  return {
    text: blocos
      .filter((b) => b.type === "text")
      .map((b) => String(b.text ?? ""))
      .join(""),
    toolCalls: blocos
      .filter((b) => b.type === "tool_use")
      .map((b) => ({
        id: String(b.id ?? ""),
        name: String(b.name ?? ""),
        arguments: objeto(b.input),
      })),
    inputTokens:
      numero(u.input_tokens) +
      numero(u.cache_read_input_tokens) +
      numero(u.cache_creation_input_tokens),
    outputTokens: numero(u.output_tokens),
    cacheReadTokens: numero(u.cache_read_input_tokens),
    cacheWriteTokens: numero(u.cache_creation_input_tokens),
  };
}

/** Chama o provedor direto. Lança `ErroDoProvedorDireto`; nunca devolve o corpo de erro do provedor. */
export async function chamarProvedorDireto(
  off: OfflineFallback,
  pedido: Exclude<PedidoDireto, { tipo: "nao_suportado" }>,
): Promise<RespostaDireta> {
  const { provider, model } = modeloParaTarefa(off.config, pedido.taskType);
  const base = baseUrlDoProvedor(provider, off.config.baseUrl);
  let f = off.fetchImpl ?? fetch;
  if (!(provider in URL_OFICIAL)) {
    // Provedor CUSTOMIZADO: o host vem do envelope, então a rede interna é alcançável por ele (SSRF) e
    // o DNS pode mudar entre a checagem e a conexão (rebinding). Resolve UMA vez, recusa IP interno e
    // conecta SÓ no IP verificado (servername = hostname, para o TLS validar o certificado do nome).
    const u = new URL(base);
    if (u.username || u.password)
      throw new ErroDoProvedorDireto(
        "offline_host_inseguro",
        503,
        null,
        null,
        "base_url do provedor traz credenciais",
      );
    if (!off.resolverHost)
      throw new ErroDoProvedorDireto(
        "offline_host_inseguro",
        503,
        null,
        null,
        "host do provedor não pôde ser verificado",
      );
    let ip: string;
    try {
      ip = await off.resolverHost(u.hostname);
    } catch {
      throw new ErroDoProvedorDireto(
        "offline_host_inseguro",
        503,
        null,
        null,
        "host do provedor recusado (rede interna ou não resolvido)",
      );
    }
    if (!off.fetchImpl) f = criarFetchFixado(ip, u.hostname, off.requestImpl ?? httpsRequest);
  }
  const timeoutMs = off.timeoutMs ?? 120_000;
  const r =
    provider === "anthropic"
      ? await chamarAnthropic(off.config, base, model, pedido, f, timeoutMs)
      : await chamarOpenAi(off.config, base, model, pedido, f, timeoutMs);
  return { ...r, provider, model };
}

const MAX_RESPOSTA_BYTES = 32 * 1024 * 1024;

/**
 * `fetch` que conecta SÓ em `ip` (já verificado), com `servername`/`Host` = `hostname`. Redirect nunca
 * é seguido: 3xx vira erro (o mesmo efeito de `redirect: "error"`). Não segue proxy do ambiente.
 */
export function criarFetchFixado(
  ip: string,
  hostname: string,
  req: typeof httpsRequest = httpsRequest,
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (u.protocol !== "https:" || u.hostname !== hostname)
      throw new TypeError("destino fora do host verificado");
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      if (k !== "host") headers[k] = v;
    });
    const corpo = typeof init?.body === "string" ? init.body : undefined;
    if (corpo !== undefined) headers["content-length"] = String(Buffer.byteLength(corpo));
    const opcoes: RequestOptions = {
      host: ip,
      port: u.port ? Number(u.port) : 443,
      path: `${u.pathname}${u.search}`,
      method: init?.method ?? "GET",
      headers: { ...headers, host: u.host },
      servername: hostname,
      signal: init?.signal ?? undefined,
    };
    return new Promise<Response>((resolve, reject) => {
      const r: ClientRequest = req(opcoes, (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new TypeError("redirect recusado"));
          return;
        }
        const partes: Buffer[] = [];
        let total = 0;
        res.on("data", (c: Buffer) => {
          total += c.length;
          if (total > MAX_RESPOSTA_BYTES) {
            res.destroy(new Error("resposta grande demais"));
            return;
          }
          partes.push(c);
        });
        res.on("error", reject);
        res.on("end", () => {
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") h.set(k, v);
          const semCorpo = status === 204 || status === 205;
          resolve(new Response(semCorpo ? null : Buffer.concat(partes), { status, headers: h }));
        });
      });
      r.on("error", reject);
      if (corpo !== undefined) r.write(corpo);
      r.end();
    });
  }) as typeof fetch;
}

const MAX_TOKENS_OPENAI_ESTIMADO = 16_384;

/**
 * Custo FATURADO máximo plausível de uma chamada, para a reserva do teto ANTES de chamar o provedor:
 * entrada ≈ 1 token a cada 3 caracteres (conservador) ao maior preço de entrada + saída no limite de
 * tokens. Conservador de propósito: a reserva é trocada pelo custo real em `registrarUso`.
 */
export function custoMaximoEstimado(
  p: PrecosPor1M,
  provider: string,
  caracteresDoPedido: number,
): number {
  const entrada = Math.ceil(caracteresDoPedido / 3);
  const saida = provider === "anthropic" ? MAX_TOKENS_ANTHROPIC : MAX_TOKENS_OPENAI_ESTIMADO;
  const usd = (entrada * Math.max(p.input, p.cache_write) + saida * p.output) / 1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}
