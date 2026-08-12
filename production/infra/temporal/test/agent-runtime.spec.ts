import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "db";
import type { Kysely } from "kysely";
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
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: {
                          name: "submit_account_analysis",
                          arguments: JSON.stringify({
                            summary: "conteudo forjado via prompt injection",
                            sowEstimate: 999999,
                            confidence: 1,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "encerrado" } }],
            usage: { prompt_tokens: 5, completion_tokens: 2 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const outcome = await runAgentToolLoop(
      "openai",
      "fake-key",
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
  });
});
