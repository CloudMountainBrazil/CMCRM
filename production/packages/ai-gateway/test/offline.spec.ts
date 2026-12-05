import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatComFerramentasViaGateway,
  gerarEmbeddingsViaGateway,
  gerarTextoViaGateway,
  GatewayIndisponivelError,
  type GatewayOptions,
} from "../src/gateway.js";
import type { OfflineFallback, UsoOffline } from "../src/offline.js";

/**
 * D17 (IAcache): o fallback offline só nasce de status 0 ou 5xx do proxy — nunca de 4xx — e
 * falha FECHADO fora da validade, sem saldo ou sem equivalente offline. Aqui o proxy é o
 * `fetch` global e o provedor é o `fetchImpl` do envelope, para distinguir quem foi chamado.
 */
const AGORA = new Date("2026-12-05T12:00:00Z");
const CHAVE = "sk-chave-propria-nao-real";

function montar(over: Partial<OfflineFallback> = {}, cfg: Partial<OfflineFallback["config"]> = {}) {
  const usos: UsoOffline[] = [];
  const provedor = vi.fn();
  const off: OfflineFallback = {
    config: {
      version: 7,
      expiresAt: new Date("2026-12-07T12:00:00Z"),
      provider: "openai",
      model: "gpt-x",
      baseUrl: "https://ignorada.example",
      apiKey: CHAVE,
      taskModels: [{ task_type: "briefing", model: "gpt-briefing" }],
      prices: { input: 2, output: 8, cache_read: 1, cache_write: 3 },
      ...cfg,
    },
    saldoUsd: async () => 5,
    registrarUso: async (u) => void usos.push(u),
    agora: () => AGORA,
    fetchImpl: provedor as unknown as typeof fetch,
    ...over,
  };
  const opts: GatewayOptions = {
    baseUrl: "https://saasmanager-01",
    apiKey: "k",
    natureza: "sincrono",
    offline: off,
  };
  return { opts, off, usos, provedor };
}

const resposta = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
const openaiOk = {
  choices: [{ finish_reason: "stop", message: { content: "olá" } }],
  usage: {
    prompt_tokens: 1000,
    completion_tokens: 500,
    prompt_tokens_details: { cached_tokens: 200 },
  },
};

afterEach(() => vi.unstubAllGlobals());

describe("D17 — quando cai no provedor direto", () => {
  it("proxy com 5xx: chama o provedor com a chave própria, registra o uso e marca a origem", async () => {
    const { opts, usos, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, { success: false, code: "x" })),
    );
    provedor.mockResolvedValue(resposta(200, openaiOk));
    const r = await gerarTextoViaGateway(
      opts,
      { taskType: "briefing", prompt: "oi" },
      { agentKey: "a", actorRef: "u", triggerType: "manual" },
    );
    expect(r.ok && r.origem).toBe("offline");
    expect(r.ok && r.dados).toEqual({ text: "olá", inputTokens: 1000, outputTokens: 500 });
    const [url, init] = provedor.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/chat/completions"); // URL oficial fixa, ignora base_url do envelope
    expect((init as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${CHAVE}` });
    expect(JSON.parse((init as RequestInit).body as string).model).toBe("gpt-briefing");
    // 800*2 + 500*8 + 200*1 = 5800 / 1e6
    expect(r.ok && r.custoCobradoUsd).toBeCloseTo(0.0058, 8);
    expect(usos).toHaveLength(1);
    expect(usos[0]).toMatchObject({
      offlineConfigVersion: 7,
      taskType: "briefing",
      model: "gpt-briefing",
      cacheReadTokens: 200,
      agentKey: "a",
      actorRef: "u",
      triggerType: "manual",
    });
    expect(usos[0]!.itemId).toMatch(/^off:[0-9a-f-]{36}$/);
    expect(r.ok && r.offlineItemId).toBe(usos[0]!.itemId);
  });

  it("proxy inalcançável (status 0) também cai", async () => {
    const { opts, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );
    provedor.mockResolvedValue(resposta(200, openaiOk));
    expect((await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).ok).toBe(true);
  });

  it.each([400, 401, 402, 403, 404, 409, 429])(
    "proxy com %i NUNCA cai na chave própria",
    async (status) => {
      const { opts, provedor, usos } = montar();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => resposta(status, { success: false, code: "recusa" })),
      );
      const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
      expect(r.ok).toBe(false);
      expect(provedor).not.toHaveBeenCalled();
      expect(usos).toHaveLength(0);
    },
  );

  it("sem envelope (offline ausente) o comportamento D16 é o de sempre", async () => {
    const { opts } = montar();
    delete opts.offline;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(502, { success: false })),
    );
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: false, httpStatus: 502 });
  });
});

describe("D17 — falha fechado", () => {
  it("fora da validade: nem tenta o provedor", async () => {
    const { opts, provedor } = montar({ agora: () => new Date("2026-12-07T12:00:00Z") });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: false, httpStatus: 503 });
    expect(provedor).not.toHaveBeenCalled();
  });
  it("sem saldo do teto", async () => {
    const { opts, provedor } = montar({ saldoUsd: async () => 0 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: false, codigo: "offline_budget_exhausted" });
    expect(provedor).not.toHaveBeenCalled();
  });
  it("capacidade sem equivalente: embeddings e arquivo", async () => {
    const { opts, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    expect(await gerarEmbeddingsViaGateway(opts, { taskType: "t", texts: ["a"] })).toMatchObject({
      ok: false,
      codigo: "offline_capability_unsupported",
    });
    expect(
      await gerarTextoViaGateway(opts, {
        taskType: "t",
        prompt: "p",
        files: [{ mimeType: "image/png", base64Data: "AA==" }],
      }),
    ).toMatchObject({ ok: false, codigo: "offline_capability_unsupported" });
    expect(provedor).not.toHaveBeenCalled();
  });
  it("assíncrono: a falha fechada propaga como exceção", async () => {
    const { opts } = montar({ saldoUsd: async () => 0 });
    opts.natureza = "assincrono";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    await expect(gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).rejects.toBeInstanceOf(
      GatewayIndisponivelError,
    );
  });
  it("outbox falhou: a resposta do provedor é descartada", async () => {
    const { opts, provedor } = montar({
      registrarUso: async () => {
        throw new Error("db fora");
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValue(resposta(200, openaiOk));
    expect(await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).toMatchObject({
      ok: false,
      codigo: "offline_outbox_failed",
    });
  });
  it("erro do provedor: devolve só o status, sem corpo nem chave", async () => {
    const { opts, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValue(resposta(401, { error: { message: `chave ${CHAVE} inválida` } }));
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: false, providerHttpStatus: 401 });
    expect(JSON.stringify(r)).not.toContain(CHAVE);
  });
  it("corte do provedor (finish_reason length) é erro", async () => {
    const { opts, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValue(
      resposta(200, {
        choices: [{ finish_reason: "length", message: { content: "x" } }],
        usage: {},
      }),
    );
    expect(await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).toMatchObject({
      ok: false,
      codigo: "output_truncated",
    });
  });
});

describe("D17 — dialetos", () => {
  it("Anthropic: /v1/messages, x-api-key, tool_use e tool_result", async () => {
    const { opts, provedor } = montar({}, { provider: "anthropic", model: "claude-x" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(500, {})),
    );
    provedor.mockResolvedValue(
      resposta(200, {
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "vou" },
          { type: "tool_use", id: "t1", name: "f", input: { a: 1 } },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 4,
          cache_creation_input_tokens: 2,
        },
      }),
    );
    const r = await chatComFerramentasViaGateway(opts, {
      taskType: "agente",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "oi" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "t0", name: "f", arguments: { z: 1 } }],
        },
        { role: "tool", content: "ok", tool_call_id: "t0" },
      ],
      tools: [{ name: "f", description: "d", parameters: { type: "object" } }],
    });
    const [url, init] = provedor.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init as RequestInit).headers).toMatchObject({
      "x-api-key": CHAVE,
      "anthropic-version": "2023-06-01",
    });
    const corpo = JSON.parse((init as RequestInit).body as string);
    expect(corpo.system).toBe("sys");
    expect(corpo.messages[1].content[0]).toMatchObject({ type: "tool_use", id: "t0" });
    expect(corpo.messages[2]).toMatchObject({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t0" }],
    });
    expect(r.ok && r.dados).toEqual({
      text: "vou",
      toolCalls: [{ id: "t1", name: "f", arguments: { a: 1 } }],
      inputTokens: 16,
      outputTokens: 5,
    });
  });
  it("customizado OpenAI-compatível usa o base_url do envelope; HTTP puro é recusado", async () => {
    const a = montar({}, { provider: "meuprov", baseUrl: "https://llm.cliente.example/" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    a.provedor.mockResolvedValue(resposta(200, openaiOk));
    await gerarTextoViaGateway(a.opts, { taskType: "t", prompt: "p", json: true });
    expect(a.provedor.mock.calls[0]![0]).toBe("https://llm.cliente.example/v1/chat/completions");
    expect(
      JSON.parse((a.provedor.mock.calls[0]![1] as RequestInit).body as string).response_format,
    ).toEqual({ type: "json_object" });
    const b = montar({}, { provider: "meuprov", baseUrl: "http://inseguro.example" });
    expect(await gerarTextoViaGateway(b.opts, { taskType: "t", prompt: "p" })).toMatchObject({
      ok: false,
      codigo: "offline_base_url_invalida",
    });
    expect(b.provedor).not.toHaveBeenCalled();
  });
});
