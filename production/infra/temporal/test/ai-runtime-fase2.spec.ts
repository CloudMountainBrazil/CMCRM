import { afterEach, describe, expect, it, vi } from "vitest";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import type { GatewayOptions, Atribuicao } from "ai-gateway";
import { runAgentToolLoop, type RunAiAgentInput } from "../src/ai/agent-runtime.js";
import { computeCostUsd, resolveModelSpec, taskTypeForAgent, PRICING_VERIFIED_AT, PROVIDER_VERIFICATION } from "../src/ai/model-catalog.js";
import { bancoVazio } from "./helpers/banco-vazio.js";

/**
 * Fase 2 do plano de produção (doc 14 §2) — provas das correções do runtime de IA.
 *
 * Cada bloco abaixo prova UM item do §2 no nível em que ele pode ser provado sem credencial
 * paga: a chamada HTTP é interceptada (`fetch` stubado).
 *
 * ETAPA 3C (doc 20) — o mock passou de simular `POST {baseUrl}/api/ai-proxy/chat` (passthrough
 * de corpo nativo do provedor, envelopado em `{ success, provider_response, ... }`) para simular
 * `POST {baseUrl}/api/ai-proxy/generate-text` (`chatComFerramentasViaGateway`, em
 * `agent-runtime.ts`), o contrato AGNÓSTICO: `{ success, text, tool_calls:[{id,name,arguments}],
 * input_tokens, output_tokens, billed_cost_usd }`, sem `provider_response` nenhum — é o CMSaaS
 * quem fala o dialeto do provedor real, não mais este arquivo nem o mock que o simula.
 *
 * A prova ponta a ponta com credencial real está no e2e da fase.
 */

const db = bancoVazio;

const gateway: GatewayOptions = { reservarSaldo: async () => ({ liquidar: async () => {}, cancelar: async () => {}, marcarIncerta: async () => {} }), baseUrl: "https://saasmanager-01", apiKey: "chave-de-teste", natureza: "assincrono" };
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

/** Resposta real de `/api/ai-proxy/generate-text` em modo ferramentas — contrato agnóstico (ETAPA 3C). */
function proxyResponse(
  resposta: { text?: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> },
  usage: { promptTokens: number; completionTokens: number },
): Response {
  return new Response(
    JSON.stringify({
      success: true,
      text: resposta.text ?? "",
      tool_calls: resposta.toolCalls ?? [],
      input_tokens: usage.promptTokens,
      output_tokens: usage.completionTokens,
      billed_cost_usd: 0.0001,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** Resposta de ERRO do proxy do CMSaaS — mesmo formato que a rota real devolve (ver server/routes/aiProxy.ts), igual nas três rotas. */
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

const noActionToolCalls = [{ id: "call_1", name: "no_action", arguments: { summary: "nada real a propor" } }];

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
      return proxyResponse({ toolCalls: noActionToolCalls }, { promptTokens: 1000, completionTokens: 50 });
    });
    vi.stubGlobal("fetch", comTeto(fetchMock));

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.status).toBe("concluido");
    // O trace prova o retry — é o que o critério de aceite do doc 14 §2 exige ver.
    expect(outcome.retryTrace?.[0]).toMatchObject({ step: 1, attempt: 1 });
    expect(outcome.tokensInput).toBe(1000);
  });

  it("erro definitivo (401) NÃO é retentado e sobe como exceção para o Temporal decidir", async () => {
    const fetchMock = vi.fn(async () => proxyErrorResponse("invalid api key", { providerHttpStatus: 401 }));
    vi.stubGlobal("fetch", comTeto(fetchMock));

    await expect(runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("429 persistente esgota as tentativas e sobe como exceção — a Activity não pode mais engolir a falha", async () => {
    const fetchMock = vi.fn(async () => proxyErrorResponse("rate limit", { providerHttpStatus: 429, providerRetryAfter: "0", code: "rate_limited" }));
    vi.stubGlobal("fetch", comTeto(fetchMock));

    await expect(runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db)).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("Fase 2 item 2 — cache de prompt contabilizado (ETAPA 3C: regressão conhecida)", () => {
  afterEach(() => vi.unstubAllGlobals());

  /**
   * Até a ETAPA 3C este teste provava que tokens de cache apareciam em `outcome.
   * tokensCachedInput` e baixavam `costUsd` — lido de `provider_response.usage.
   * prompt_tokens_details.cached_tokens`, o formato NATIVO da OpenAI que `callOpenAi` sabia ler.
   *
   * `generate-text` não devolve informação de cache nenhuma (medido contra o CMSaaS real,
   * 20/10/2026: a resposta é `{success, text, tool_calls, input_tokens, output_tokens,
   * billed_cost_usd}`, sem nenhum campo de cache) — a visibilidade de cache passou para o
   * CMSaaS, que decide e paga o cache do lado dele sem reportar de volta. O CMCRM não tem mais
   * como provar, nem como se beneficiar na própria conta: `costUsd` passou a ser `billed_cost_usd`
   * direto (ver `callModel`), nunca mais um cálculo local que pudesse descontar cache.
   *
   * Este teste passa a provar o novo chão, não finge que a capacidade antiga ainda existe.
   */
  it("tokensCachedInput fica sempre em 0, e costUsd é exatamente o billed_cost_usd do proxy, nunca um cálculo local por tabela de preço", async () => {
    vi.stubGlobal("fetch", comTeto(vi.fn(async () => proxyResponse({ toolCalls: noActionToolCalls }, { promptTokens: 1000, completionTokens: 50 }))));

    const outcome = await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("assistente-comercial"), null, db);

    expect(outcome.tokensCachedInput).toBe(0);
    expect(outcome.pricingSource).toBe("proxy");
    expect(outcome.costUsd).toBeCloseTo(0.0001, 6);
  });
});

describe("Fase 2 item 7 — execução truncada deixa de contar como sucesso", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("esgotar o limite de passos devolve status 'truncado', não 'concluido'", async () => {
    // O modelo pede a MESMA tool de leitura para sempre, sem nunca chegar a uma tool terminal.
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async () => proxyResponse({ toolCalls: [{ id: "call_x", name: "list_my_open_tasks", arguments: {} }] }, { promptTokens: 100, completionTokens: 10 }))),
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
      comTeto(vi.fn(async (_url: string, init: RequestInit) => {
        // ETAPA 3C: o corpo enviado ao proxy é agora PLANO (`task_type`/`messages`/`tools` na
        // raiz, sem `provider`/`model`/`body` envelopando um dialeto nativo).
        const envelope = JSON.parse(String(init.body)) as { tools: Array<{ name: string }> };
        toolsEnviadas = envelope.tools.map((t) => t.name);
        return proxyResponse({ toolCalls: noActionToolCalls }, { promptTokens: 100, completionTokens: 10 });
      })),
    );

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("qualidade-crm"), null, db, { autonomyLevel: "sempre_humana" });
    expect(toolsEnviadas).not.toContain("propose_suggestion");

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("qualidade-crm"), null, db, { autonomyLevel: "pacote_aprovacao" });
    expect(toolsEnviadas).toContain("propose_suggestion");
  });
});

describe("Fase 2 item 9 — structured output com schema fechado", () => {
  afterEach(() => vi.unstubAllGlobals());

  /**
   * ETAPA 3C: `strict: true` deixou de ser um campo de fio — o contrato agnóstico de
   * `generate-text` só aceita `{name, description, parameters}` (ver `chatComFerramentasViaGateway`
   * em `ai-gateway`); quem decide o equivalente por provedor é o CMSaaS. O que continua
   * verdadeiro, e é o que este teste prova agora, é que o SCHEMA que viaja dentro de
   * `parameters` continua fechado (`toStrictSchema`, em `agent-runtime.ts`, não mudou):
   * `additionalProperties: false` e toda propriedade em `required`.
   */
  it("todas as tools viajam com schema fechado (additionalProperties:false, tudo em required)", async () => {
    let tools: Array<{ name: string; parameters: { additionalProperties?: boolean; required?: string[]; properties?: Record<string, unknown> } }> = [];
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async (_url: string, init: RequestInit) => {
        const envelope = JSON.parse(String(init.body)) as { tools: typeof tools };
        tools = envelope.tools;
        return proxyResponse({ toolCalls: noActionToolCalls }, { promptTokens: 100, completionTokens: 10 });
      })),
    );

    await runAgentToolLoop("openai", gateway, atribuicaoPadrao, baseInput("analise-ia"), null, db);

    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(tool.parameters.additionalProperties).toBe(false);
      // Sob strict, TODA propriedade precisa estar em `required` (as opcionais viraram nullable).
      expect([...(tool.parameters.required ?? [])].sort()).toEqual(Object.keys(tool.parameters.properties ?? {}).sort());
    }
  });

  // ETAPA 3C — teste removido ("argumento malformado numa tool terminal falha de forma visível
  // em vez de virar {}"): provava que uma string de `arguments` com JSON malformado, vinda do
  // provedor, caía no `catch` de `JSON.parse` em `runAgentToolLoop` e virava falha visível, não
  // um `{}` silencioso. Esse caminho ficou estruturalmente inalcançável por este transporte: o
  // CMSaaS agora entrega `tool_calls[].arguments` já como OBJETO (ele mesmo fez o parse do
  // dialeto nativo do provedor — ver `chatComFerramentasViaGateway`), e `callModel` só o
  // RE-serializa com `JSON.stringify` para preencher o `ChatMessage` canônico — serializar um
  // objeto que já veio de `JSON.parse` sempre produz JSON válido, então o `catch` em
  // `runAgentToolLoop` (mantido no código, defesa em profundidade) não tem mais como ser
  // exercitado simulando a resposta HTTP. Medido, não hipotético: tentar reproduzir o cenário
  // antigo (string malformada) não falha mais do jeito que este teste verificava.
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
  });
});
