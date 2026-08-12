import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "db";
import type { Kysely } from "kysely";
import { runAgentToolLoop, type RunAiAgentInput } from "../src/ai/agent-runtime.js";
import { computeCostUsd, resolveModelSpec, taskTypeForAgent, PRICING_VERIFIED_AT, PROVIDER_VERIFICATION } from "../src/ai/model-catalog.js";

/**
 * Fase 2 do plano de produção (doc 14 §2) — provas das correções do runtime de IA.
 *
 * Cada bloco abaixo prova UM item do §2 no nível em que ele pode ser provado sem credencial
 * paga: a chamada HTTP ao provedor é interceptada (`fetch` stubado), então o que se verifica é
 * o comportamento do runtime diante de respostas reais do provedor — 429 com `Retry-After`,
 * usage com `cached_tokens`, limite de passos. A prova ponta a ponta com credencial real está
 * no e2e da fase.
 */

const db = { withPlugin: () => db } as unknown as Kysely<Database>;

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

/** Resposta OpenAI mínima, no formato de fio real da Chat Completions. */
function openAiResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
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
  usage: { prompt_tokens: 1000, completion_tokens: 50 },
};

describe("Fase 2 item 1 — retry com backoff no caminho de IA", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("um 429 transitório é retentado e a execução se recupera, sem perder os tokens já pagos", async () => {
    const calls: number[] = [];
    const fetchMock = vi.fn(async () => {
      calls.push(Date.now());
      if (calls.length === 1) {
        // Retry-After curto para o teste não depender de tempo de parede real.
        return openAiResponse({ error: { message: "rate limit" } }, { status: 429, headers: { "retry-after": "0" } });
      }
      return openAiResponse(noActionMessage);
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await runAgentToolLoop("openai", "chave-de-teste", baseInput("assistente-comercial"), null, db);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe("concluido");
    // O trace prova o retry — é o que o critério de aceite do doc 14 §2 exige ver.
    expect(outcome.retryTrace?.[0]).toMatchObject({ step: 1, attempt: 1 });
    expect(outcome.tokensInput).toBe(1000);
  });

  it("erro definitivo (401) NÃO é retentado e sobe como exceção para o Temporal decidir", async () => {
    const fetchMock = vi.fn(async () => openAiResponse({ error: { message: "invalid api key" } }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runAgentToolLoop("openai", "chave-invalida", baseInput("assistente-comercial"), null, db)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("429 persistente esgota as tentativas e sobe como exceção — a Activity não pode mais engolir a falha", async () => {
    const fetchMock = vi.fn(async () => openAiResponse({ error: { message: "rate limit" } }, { status: 429, headers: { "retry-after": "0" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(runAgentToolLoop("openai", "chave-de-teste", baseInput("assistente-comercial"), null, db)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("Fase 2 item 2 — cache de prompt contabilizado", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tokens servidos do cache aparecem no outcome e barateiam o custo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        openAiResponse({
          ...noActionMessage,
          usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } },
        }),
      ),
    );

    const outcome = await runAgentToolLoop("openai", "chave-de-teste", baseInput("assistente-comercial"), null, db);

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
        openAiResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{ id: "call_x", type: "function", function: { name: "list_my_open_tasks", arguments: "{}" } }],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 10 },
        }),
      ),
    );

    const outcome = await runAgentToolLoop("openai", "chave-de-teste", baseInput("assistente-comercial"), null, db);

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
        const body = JSON.parse(String(init.body)) as { tools: Array<{ function: { name: string } }> };
        toolsEnviadas = body.tools.map((t) => t.function.name);
        return openAiResponse(noActionMessage);
      }),
    );

    await runAgentToolLoop("openai", "chave-de-teste", baseInput("qualidade-crm"), null, db, { autonomyLevel: "sempre_humana" });
    expect(toolsEnviadas).not.toContain("propose_suggestion");

    await runAgentToolLoop("openai", "chave-de-teste", baseInput("qualidade-crm"), null, db, { autonomyLevel: "pacote_aprovacao" });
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
        tools = (JSON.parse(String(init.body)) as { tools: typeof tools }).tools;
        return openAiResponse(noActionMessage);
      }),
    );

    await runAgentToolLoop("openai", "chave-de-teste", baseInput("analise-ia"), null, db);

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
        openAiResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{ id: "call_bad", type: "function", function: { name: "no_action", arguments: "{isto não é json" } }],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      ),
    );

    const outcome = await runAgentToolLoop("openai", "chave-de-teste", baseInput("assistente-comercial"), null, db);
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
