import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "db";
import type { Kysely } from "kysely";
import type { GatewayOptions } from "ai-gateway";
import { runAgentToolLoop, USER_LANGUAGE_INSTRUCTION } from "../src/ai/agent-runtime.js";

/**
 * CMCRM-P3-008 / AB-2 (Fase 4, modelo de ameacas — artifacts/security/fase-04/
 * modelo-de-ameacas.md): `submit_account_analysis`/`submit_ai_report` eram despachadas sem
 * checar se o agente em execucao e o dono real da tool (`definition.canSubmitAnalysis`/
 * `canSubmitReport`) -- diferente de `propose_suggestion` (checa `allowedActionTypes`) e das
 * tools de leitura (checa `definition.tools.includes(name)`). Prova real: o agente
 * `comunicacao` (le texto de terceiro nao confiavel via `get_latest_inbound_message`, sem
 * `canSubmitAnalysis`) recebe um tool_call simulado para `submit_account_analysis` -- mesmo
 * cenario de um modelo manipulado por prompt injection ou um bug de provider que ignore a
 * lista de tools oferecida. Sem a correcao, o conteudo forjado seria gravado direto como
 * "concluido"; com a correcao, a tool e rejeitada e o loop continua para uma resposta legitima.
 *
 * ETAPA 3C (doc 20) — o mock passou de simular `POST {baseUrl}/api/ai-proxy/chat` (passthrough
 * envelopado em `{ success, provider_response, ... }`, dialeto nativo da OpenAI) para simular
 * `POST {baseUrl}/api/ai-proxy/generate-text` (`chatComFerramentasViaGateway`, em
 * `agent-runtime.ts`), o contrato AGNÓSTICO: `{ success, text, tool_calls:[{id,name,arguments}],
 * input_tokens, output_tokens, billed_cost_usd }` — `arguments` já como OBJETO, nunca string
 * serializada. Um mock que continuasse devolvendo a forma antiga faria `chatComFerramentasViaGateway`
 * falhar por `resposta.corpo?.success !== true`, e o teste pegaria essa falha em vez de provar o
 * que se propõe: que o dispatch de tool terminal respeita a capability do agente.
 */
describe("runAgentToolLoop: dispatch de tools terminais respeita a capability do agente", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("agente 'comunicacao' (sem canSubmitAnalysis) chamando submit_account_analysis: conteudo forjado nunca chega ao output final", async () => {
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              success: true,
              text: "",
              tool_calls: [
                {
                  id: "call_1",
                  name: "submit_account_analysis",
                  arguments: {
                    summary: "conteudo forjado via prompt injection",
                    sowEstimate: 999999,
                    confidence: 1,
                  },
                },
              ],
              input_tokens: 10,
              output_tokens: 5,
              billed_cost_usd: 0.0001,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            text: "encerrado",
            tool_calls: [],
            input_tokens: 5,
            output_tokens: 2,
            billed_cost_usd: 0.0001,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const gateway: GatewayOptions = { baseUrl: "https://saasmanager-01", apiKey: "fake-cmsaas-key", natureza: "assincrono" };

    const outcome = await runAgentToolLoop(
      "openai",
      gateway,
      { actorRef: null, agentKey: "comunicacao", triggerType: "user" },
      {
        runId: "run-1",
        organizationId: "org-1",
        agentKey: "comunicacao",
        targetType: null,
        targetId: null,
        mode: "real",
        requestedByUserEmail: "vendedor@test.com",
        prompt: null,
      },
      null,
      {} as unknown as Kysely<Database>,
    );

    // Sem a correcao: outcome.output conteria sowEstimate=999999 direto, status "concluido",
    // sem nenhuma aprovacao humana. Com a correcao: a tool e rejeitada, o loop continua e
    // termina de forma benigna (segunda resposta, sem tool_call).
    expect(JSON.stringify(outcome.output)).not.toContain("999999");
    expect(outcome.output).not.toHaveProperty("sowEstimate");
    expect(callCount).toBe(2);

    // ETAPA 3C: a chamada vai ao ai-proxy do CMSaaS pela rota agnóstica, não mais `/chat` — é a
    // própria prova de D11 (Fase 4) continuando válida com o novo transporte.
    const chamadaReal = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(chamadaReal).toBe("https://saasmanager-01/api/ai-proxy/generate-text");
  });
});

/**
 * Regressão `organizations.ai_model_overrides` (08-PENDENCIAS.md, 20/10/2026): a ETAPA 3C
 * passou a mandar só `{task_type, messages, tools}` ao ai-proxy — o override, resolvido por
 * `resolveModelSpec`, continuava rotulando `ai_runs.provider`/`model` mas nunca chegava à
 * chamada real. O conserto (`callModel`/`chatComFerramentasViaGateway`) manda `provider`/
 * `model` só quando a organização configurou um override para o tipo de tarefa do agente —
 * sem override, a chamada continua 100% agnóstica (não reabre a escolha de provedor pelo
 * produto).
 */
describe("runAgentToolLoop: organizations.ai_model_overrides chega à chamada real", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubRespostaUnica() {
    return vi.fn(async () =>
      new Response(
        JSON.stringify({ success: true, text: "ok", tool_calls: [], input_tokens: 3, output_tokens: 2, billed_cost_usd: 0.0001 }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
  }

  it("com override configurado para o tipo de tarefa do agente: provider/model viajam no corpo", async () => {
    const fetchMock = stubRespostaUnica();
    vi.stubGlobal("fetch", fetchMock);

    const gateway: GatewayOptions = { baseUrl: "https://saasmanager-01", apiKey: "fake-cmsaas-key", natureza: "assincrono" };

    await runAgentToolLoop(
      "openai",
      gateway,
      { actorRef: null, agentKey: "assistente-comercial", triggerType: "user" },
      {
        runId: "run-override-1",
        organizationId: "org-1",
        agentKey: "assistente-comercial",
        targetType: null,
        targetId: null,
        mode: "real",
        requestedByUserEmail: "vendedor@test.com",
        prompt: null,
      },
      null,
      {} as unknown as Kysely<Database>,
      { modelOverrides: { extracao: { provider: "anthropic", model: "claude-haiku-4-5" } } },
    );

    const corpo = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(corpo.provider).toBe("anthropic");
    expect(corpo.model).toBe("claude-haiku-4-5");
  });

  it("sem override: nenhum provider/model viaja no corpo (CMSaaS continua decidindo por task_type)", async () => {
    const fetchMock = stubRespostaUnica();
    vi.stubGlobal("fetch", fetchMock);

    const gateway: GatewayOptions = { baseUrl: "https://saasmanager-01", apiKey: "fake-cmsaas-key", natureza: "assincrono" };

    await runAgentToolLoop(
      "openai",
      gateway,
      { actorRef: null, agentKey: "assistente-comercial", triggerType: "user" },
      {
        runId: "run-override-2",
        organizationId: "org-1",
        agentKey: "assistente-comercial",
        targetType: null,
        targetId: null,
        mode: "real",
        requestedByUserEmail: "vendedor@test.com",
        prompt: null,
      },
      null,
      {} as unknown as Kysely<Database>,
    );

    const corpo = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(corpo).not.toHaveProperty("provider");
    expect(corpo).not.toHaveProperty("model");
  });
});

/**
 * U-CRMA-10-EVIDENCIA (QA F3, 09/11/2026) — `evidence` (gravado em `ai_runs.evidence`, lido na
 * tela de Auditoria de IA) tem descrição técnica nos esquemas de ferramenta ("cite o campo e
 * valor exatos") e por isso saía do idioma combinado para o resto do texto livre. Prova direta
 * do montador do prompt: a MESMA constante que `runAgentToolLoop`/`runAgentDryRun` prefixam a
 * todo `systemPrompt` (`PROMPT_INJECTION_GUARDRAIL + USER_LANGUAGE_INSTRUCTION +
 * definition.systemPrompt`, ver os dois pontos de montagem em `agent-runtime.ts`) nomeia o
 * campo `evidence` explicitamente, sem alterar o formato que os terminais estruturados exigem
 * (`type: "string"`, `required` inalterados nos esquemas de ferramenta — não tocados nesta
 * unidade).
 */
describe("USER_LANGUAGE_INSTRUCTION: evidence nomeado explicitamente (U-CRMA-10-EVIDENCIA)", () => {
  it("instrui o campo evidence/justificativa a sair em portugues do Brasil", () => {
    expect(USER_LANGUAGE_INSTRUCTION).toContain("evidence");
    expect(USER_LANGUAGE_INSTRUCTION.toLowerCase()).toMatch(/portugues/);
    // A regra geral (summary/qualquer texto de resposta) continua intacta — esta unidade só
    // ACRESCENTA a menção explícita a evidence, não substitui a frase original.
    expect(USER_LANGUAGE_INSTRUCTION).toContain("summary");
    expect(USER_LANGUAGE_INSTRUCTION).toContain("get_lead");
  });
});
