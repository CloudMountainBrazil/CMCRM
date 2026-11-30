import { afterEach, describe, expect, it, vi } from "vitest";
import { callAiProxyGenerateText } from "../src/platform/cmsaas-client.js";

/** CM2 (30/11/2026): o corpo do teste de IA do Billing nunca leva `provider`/`model`. */
describe("callAiProxyGenerateText: corpo sem provider/model", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("manda só task_type e prompt ao /api/ai-proxy/generate-text", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, text: "ok", billed_cost_usd: 0 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await callAiProxyGenerateText({ baseUrl: "https://saasmanager-01", apiKey: "fake" }, { task_type: "analise-ia", prompt: "oi" });

    const corpo = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(Object.keys(corpo).sort()).toEqual(["prompt", "task_type"]);
  });
});
