import { afterEach, describe, expect, it, vi } from "vitest";
import { comTeto } from "../../../packages/ai-gateway/test/cmsaas-substituto.js";
import { MockActivityEnvironment } from "@temporalio/testing";
import type { GatewayOptions } from "ai-gateway";
import { chaveDaTentativa } from "../src/ai/chave-da-tentativa.js";
import { runAgentToolLoop } from "../src/ai/agent-runtime.js";
import { bancoVazio } from "./helpers/banco-vazio.js";

/**
 * Decisão do dono, 12/11/2026 ("chave nova por tentativa"): a MESMA Activity manda chaves
 * DIFERENTES na tentativa 1 e na 2 do Temporal, e dentro de UMA tentativa o retry interno
 * (429) manda a MESMA chave.
 */
describe("Idempotency-Key: nova por tentativa da Activity, igual no retry interno", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function chavesEnviadasNaTentativa(attempt: number): Promise<string[]> {
    const chaves: string[] = [];
    let n = 0;
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async (_url: string, init: RequestInit) => {
        chaves.push((init.headers as Record<string, string>)["Idempotency-Key"]!);
        n += 1;
        const corpo = n === 1
          ? { success: false, error: "rate_limited" }
          : { success: true, text: "ok", tool_calls: [], input_tokens: 1, output_tokens: 1, billed_cost_usd: 0 };
        return new Response(JSON.stringify(corpo), { status: n === 1 ? 429 : 200, headers: { "content-type": "application/json" } });
      })),
    );
    vi.useFakeTimers();
    // A MESMA chave de entrada (gerada pelo workflow) nas duas tentativas.
    const env = new MockActivityEnvironment({ attempt });
    const gateway: GatewayOptions = {
      reservarSaldo: async () => ({ liquidar: async () => {}, cancelar: async () => {}, marcarIncerta: async () => {} }),
      baseUrl: "https://saasmanager-01",
      apiKey: "fake",
      natureza: "assincrono",
      idempotencyKey: await env.run(async () => chaveDaTentativa("11111111-1111-4111-8111-111111111111")),
    };
    const exec = runAgentToolLoop(
      "openai",
      gateway,
      { actorRef: null, agentKey: "comunicacao", triggerType: "user" },
      { runId: "r", organizationId: "o", agentKey: "comunicacao", targetType: null, targetId: null, mode: "real", requestedByUserEmail: "v@test.com", prompt: null },
      null,
      bancoVazio,
    );
    await vi.runAllTimersAsync();
    await exec;
    vi.useRealTimers();
    return chaves;
  }

  it("tentativa 1 x tentativa 2 mandam chaves diferentes; o retry interno repete a da tentativa", async () => {
    const t1 = await chavesEnviadasNaTentativa(1);
    const t2 = await chavesEnviadasNaTentativa(2);
    expect(t1.length).toBeGreaterThanOrEqual(2); // 429 + retry
    expect(new Set(t1).size).toBe(1);
    expect(new Set(t2).size).toBe(1);
    expect(t1[0]).not.toBe(t2[0]);
    expect(chaveDaTentativa(undefined)).toBeUndefined();
    for (const c of [t1[0]!, t2[0]!]) expect(c).toMatch(/^[A-Za-z0-9._:-]{1,200}$/);
  });
});
