import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "db";
import type { Kysely } from "kysely";
import type { GatewayOptions, Atribuicao } from "ai-gateway";
import { runAgentToolLoop, type RunAiAgentInput } from "../src/ai/agent-runtime.js";
import { computeCostUsd, resolveModelSpec, taskTypeForAgent, PRICING_VERIFIED_AT, PROVIDER_VERIFICATION } from "../src/ai/model-catalog.js";

/**
 * Fase 2 do plano de produção (doc 14 §2) — provas das correções do runtime de IA.
 *
 * Cada bloco abaixo prova UM item do §2 no nível em que ele pode ser provado sem credencial
 * paga: a chamada HTTP é interceptada (`fetch` stubado) — desde a Fase 4 do doc 14 (D11), não
 * mais a chamada direta ao provedor, e sim `POST {baseUrl}/api/ai-proxy/chat`, o ai-proxy do
 * CMSaaS. O mock devolve a resposta do provedor ENVELOPADA em
 * `{ success, provider_response, input_tokens, output_tokens, ... }`, que é o que a rota real
 * devolve — envelopar errado faria `chatViaGateway` rejeitar a resposta por
 * `success !== true` antes mesmo de o teste chegar ao que se propõe provar.
 *
 * A prova ponta a ponta com credencial real está no e2e da fase.
 */

const db = { withPlugin: () => db } as unknown as Kysely<Database>;

const gateway: GatewayOptions = { baseUrl: "https://saasmanager-01", apiKey: "chave-de-teste", natureza: "assincrono" };
const atribuicaoPadrao: Atribuicao = { actorRef: null, agentKey: null, triggerType: "user" };

function baseInput(agentKey: string): RunAiAgentInput {
  return {
    runId: "11111111-1111-1111-1111-111111111111",
    organizationId: "22222222-2222-2222-2222-222222222222",
    agentKey,
    targetType: null,
    targetId: null,
    mode: "real",
    requestedByUserEmail: "vendedor@exemplo.com",
    prompt: null,
  };
}

/**
 * Resposta do ai-proxy do CMSaaS envelopando uma resposta OpenAI mínima, no formato de fio real
 * da Chat Completions. `providerResponse` é o corpo que iria dentro de `provider_response`.
 *
 * `callOpenAi` (agent-runtime.ts) lê os tokens de `provider_response.usage` — o formato NATIVO
 * do provedor —, não dos `*_tokens` do nível de cima do envelope (esses alimentam a bilhetagem
 * do CMSaaS, um extrato independente do MESMO payload). Este helper injeta `usage` dentro do
 * `providerResponse`, a menos que quem chamou já tenha posto um — é o que faz os dois números
 * concordarem, igual na vida real, sem cada teste ter de repetir os dois lugares.
 */
function proxyResponse(providerResponse: any, usage: { promptTokens: number; completionTokens: number }): Response {
  const comUsage = providerResponse?.usage
    ? providerResponse
    : { ...providerResponse, usage: { prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens } };
  return new Response(
    JSON.stringify({
      success: true,
      provider_response: comUsage,
      input_tokens: usage.promptTokens,
      output_tokens: usage.completionTokens,
      cached_input_tokens: 0,
      billed_cost_usd: 0.0001,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** Resposta de ERRO do proxy do CMSaaS — mesmo formato que a rota real devolve (ver server/routes/aiProxy.ts). */
function proxyErrorResponse(message: string, opts: { providerHttpStatus: number; providerRetryAfter?: string | null; code?: string }): Response {
  return new Response(
    JSON.stringify({
      success: false,
      code: opts.code ?? "provider_error",
      message,
      provider_http_status: opts.providerHttpStatus,
      provider_retry_after: opts.providerRetryAfter ?? null,
    }),
    { status: 502, headers: { "content-type": "application/json" } },
  );
}

const noActionMessage = {
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "call_1", type: "function", function: { name: "no_action", arguments: JSON.stringify({ summary: "nada real a propor" }) } }],
      },
    },
  ],
};

describe("Fase 2 item 1 — retry com backoff no caminho de IA", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("um 429 transitório é retentado e a execução se recupera, sem perder os tokens já pagos", async () => {
    const calls: number[] = [];
    const fetchMock = vi.fn(async () => {
      calls.push(Date.now());
      if (calls.length === 1) {
        // Retry-After curto para o teste não depender de tempo de parede real — atravessa o
        // proxy inteiro (D11) até `parseRetryAfterMs` reconstruir o mesmo backoff exato.
        return proxyErrorResponse("rate limit", { providerHttpStatus: 429, providerRetryAfter: "0", code: "rate_limited" });
      }
      return proxyResponse(noActionMessage, { promptTokens: 1000, completionTokens: 50 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe("concluido");
    // O trace prova o retry — é o que o critério de aceite do doc 14 §2 exige ver.
    expect(outcome.retryTrace?.[0]).toMatchObject({ step: 1, attempt: 1 });
    expect(outcome.tokensInput).toBe(1000);
  });

  it("erro definitivo (401) NÃO é retentado e sobe como exceção para o Temporal decidir", async () => {
    const fetchMock = vi.fn(async () => proxyErrorResponse("invalid api key", { providerHttpStatus: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("429 persistente esgota as tentativas e sobe como exceção — a Activity não pode mais engolir a falha", async () => {
    const fetchMock = vi.fn(async () => proxyErrorResponse("rate limit", { providerHttpStatus: 429, providerRetryAfter: "0", code: "rate_limited" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("Fase 2 item 2 — cache de prompt contabilizado", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tokens servidos do cache aparecem no outcome e barateiam o custo", async () => {
    // O que `callOpenAi` lê é `provider_response.usage.prompt_tokens_details.cached_tokens` —
    // o formato NATIVO da OpenAI —, não os `*_tokens` do envelope do proxy (esses alimentam a
    // bilhetagem do CMSaaS, e são um extrato independente do mesmo payload). Um teste que só
    // preenchesse o envelope passaria mesmo se `callOpenAi` estivesse lendo do lugar errado.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(
          { ...noActionMessage, usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } } },
          { promptTokens: 1000, completionTokens: 50 },
        ),
      ),
    );

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);

    expect(outcome.tokensCachedInput).toBe(800);
    // 200 tokens ao preço cheio + 800 ao preço de cache é estritamente mais barato que 1000 cheios.
    const spec = resolveModelSpec("openai", taskTypeForAgent("assistente-comercial")).spec;
    const semCache = computeCostUsd(spec, { inputTokens: 1000, outputTokens: 50 });
    expect(outcome.costUsd).toBeLessThan(semCache);
  });
});

describe("Fase 2 item 7 — execução truncada deixa de contar como sucesso", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("esgotar o limite de passos devolve status 'truncado', não 'concluido'", async () => {
    // O modelo pede a MESMA tool de leitura para sempre, sem nunca chegar a uma tool terminal.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(
          {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: "call_x", type: "function", function: { name: "list_my_open_tasks", arguments: "{}" } }],
                },
              },
            ],
          },
          { promptTokens: 100, completionTokens: 10 },
        ),
      ),
    );

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);

    expect(outcome.status).toBe("truncado");
    expect(outcome.errorMessage).toMatch(/limite de passos/);
  });
});

describe("Fase 2 item 5 — autonomy_level com efeito real", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("com autonomia 'sempre_humana' a tool de propor ação não é sequer oferecida ao modelo", async () => {
    let toolsEnviadas: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        // O corpo enviado ao proxy é o ENVELOPE (task_type/provider/model/body/atribuição), e o
        // corpo nativo do provedor (com `tools`) vai dentro de `.body` — não no nível de cima.
        const envelope = JSON.parse(String(init.body)) as { body: { tools: Array<{ function: { name: string } }> } };
        toolsEnviadas = envelope.body.tools.map((t) => t.function.name);
        return proxyResponse(noActionMessage, { promptTokens: 100, completionTokens: 10 });
      }),
    );

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("qualidade-crm"), null, db, { autonomyLevel: "sempre_humana" });
    expect(toolsEnviadas).not.toContain("propose_suggestion");

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("qualidade-crm"), null, db, { autonomyLevel: "pacote_aprovacao" });
    expect(toolsEnviadas).toContain("propose_suggestion");
  });
});

describe("Fase 2 item 9 — structured output strict e falha de parse visível", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("todas as tools são enviadas com strict e schema fechado", async () => {
    let tools: Array<{ function: { name: string; strict?: boolean; parameters: { additionalProperties?: boolean; required?: string[]; properties?: Record<string, unknown> } } }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const envelope = JSON.parse(String(init.body)) as { body: { tools: typeof tools } };
        tools = envelope.body.tools;
        return proxyResponse(noActionMessage, { promptTokens: 100, completionTokens: 10 });
      }),
    );

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("analise-ia"), null, db);

    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(tool.function.strict).toBe(true);
      expect(tool.function.parameters.additionalProperties).toBe(false);
      // Sob strict, TODA propriedade precisa estar em `required` (as opcionais viraram nullable).
      expect([...(tool.function.parameters.required ?? [])].sort()).toEqual(Object.keys(tool.function.parameters.properties ?? {}).sort());
    }
  });

  it("argumento malformado numa tool terminal falha de forma visível em vez de virar {}", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(
          {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: "call_bad", type: "function", function: { name: "no_action", arguments: "{isto não é json" } }],
                },
              },
            ],
          },
          { promptTokens: 10, completionTokens: 5 },
        ),
      ),
    );

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);
    expect(outcome.status).toBe("falha");
    expect(outcome.errorMessage).toMatch(/argumentos inválidos/);
  });
});

describe("Fase 2 — catálogo de modelos por tipo de tarefa", () => {
  it("cada tipo de tarefa resolve para um modelo diferente, e não mais um só barato para tudo", () => {
    const extracao = resolveModelSpec("openai", "extracao").spec.model;
    const redacao = resolveModelSpec("openai", "redacao").spec.model;
    const raciocinio = resolveModelSpec("openai", "raciocinio").spec.model;
    expect(new Set([extracao, redacao, raciocinio]).size).toBe(3);
  });

  it("override de modelo desconhecido calcula custo com preço declaradamente estimado", () => {
    const resolved = resolveModelSpec("openai", "raciocinio", { raciocinio: { model: "modelo-que-nao-existe-no-catalogo" } });
    expect(resolved.spec.model).toBe("modelo-que-nao-existe-no-catalogo");
    expect(resolved.pricingSource).toBe("fallback");
  });

  it("o cache barateia o custo na proporção do preço de cache do modelo", () => {
    const spec = resolveModelSpec("anthropic", "extracao").spec;
    const cheio = computeCostUsd(spec, { inputTokens: 10_000, outputTokens: 0 });
    const cacheado = computeCostUsd(spec, { inputTokens: 10_000, outputTokens: 0, cachedInputTokens: 10_000 });
    expect(cacheado).toBeCloseTo(cheio / 10, 6);
  });

  it("a tabela de preços declara a data em que foi verificada e o estado real de cada adaptador", () => {
    expect(PRICING_VERIFIED_AT).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PROVIDER_VERIFICATION.openai.verified).toBe(true);
    // Enquanto não houver credencial real, a UI precisa dizer isto ao admin.
    expect(PROVIDER_VERIFICATION.anthropic.verified).toBe(false);
    expect(PROVIDER_VERIFICATION.gemini.verified).toBe(false);
  });
});
