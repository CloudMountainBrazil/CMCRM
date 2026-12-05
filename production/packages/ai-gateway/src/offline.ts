// IAcache (D17, 05/12/2026) — chamada DIRETA ao provedor quando o ai-proxy do CMSaaS não responde.
//
// Só `fetch`, sem SDK de provedor (desenho-iacache-keyset.md §2). Este arquivo não conhece banco
// nem criptografia: recebe a configuração já aberta e validada (`OfflineAtivo`) e um registrador
// de uso. Quem decide SE entra aqui é `chamar` em gateway.ts (status 0 ou 5xx, nunca 4xx).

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
  /** Saldo do teto em valor FATURADO: orçamento − faturado na emissão − estimado offline já feito. Lido a cada chamada. */
  saldoUsd: () => Promise<number>;
  /** Grava o uso no outbox (e no acumulador do teto) ANTES de a resposta ser entregue. */
  registrarUso: (uso: UsoOffline) => Promise<void>;
  agora?: () => Date;
  fetchImpl?: typeof fetch;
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
  const f = off.fetchImpl ?? fetch;
  const timeoutMs = off.timeoutMs ?? 120_000;
  const r =
    provider === "anthropic"
      ? await chamarAnthropic(off.config, base, model, pedido, f, timeoutMs)
      : await chamarOpenAi(off.config, base, model, pedido, f, timeoutMs);
  return { ...r, provider, model };
}
