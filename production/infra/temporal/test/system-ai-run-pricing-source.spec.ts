import { describe, expect, it } from "vitest";
import { buildSystemAiRunRow, PRICING_SOURCE_PROXY } from "../src/ai/system-ai-run.js";

/**
 * f4-cmcrm-r6i: atividade de sistema do worker sai pelo proxy do CMSaaS e grava o faturado em
 * `cost_usd`; `pricing_source` tem de ser "proxy" ou o cartão de billing conta a chamada duas vezes.
 */
describe("buildSystemAiRunRow", () => {
  const base = { task: "embeddings-documento", targetType: "document", targetId: "d1", provider: "openai", model: "m", costUsd: 0.0123, summary: { chunks: 2 } };

  it("grava pricing_source=proxy e cost_usd = faturado", () => {
    const row = buildSystemAiRunRow("org-1", base, "2026-11-11T00:00:00.000Z");
    expect(row.pricing_source).toBe("proxy");
    expect(PRICING_SOURCE_PROXY).toBe("proxy");
    expect(row.cost_usd).toBe("0.0123");
    expect(row.agent_key).toBe("sistema:embeddings-documento");
    expect(row.trigger_type).toBe("sistema");
  });

  it.each(["briefing-reuniao", "transcricao-reuniao", "enriquecimento-edital", "ocr-cnpj"])("%s também sai como proxy", (task) => {
    expect(buildSystemAiRunRow("org-1", { ...base, task }, "t").pricing_source).toBe("proxy");
  });

  it("tokens ausentes viram 0", () => {
    const row = buildSystemAiRunRow("org-1", base, "t");
    expect([row.tokens_input, row.tokens_output, row.tokens_cached_input]).toEqual([0, 0, 0]);
  });
});
