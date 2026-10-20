import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "db";
import type { Kysely } from "kysely";
import type { GatewayOptions } from "ai-gateway";
import { runAgentToolLoop } from "../src/ai/agent-runtime.js";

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
