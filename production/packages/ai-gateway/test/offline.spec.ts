import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatComFerramentasViaGateway,
  gerarEmbeddingsViaGateway,
  gerarTextoViaGateway,
  GatewayIndisponivelError,
  type GatewayOptions,
} from "../src/gateway.js";
import {
  criarFetchFixado,
  custoMaximoEstimado,
  type OfflineFallback,
  type UsoOffline,
} from "../src/offline.js";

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
    reservarTeto: async () => true,
    liberarTeto: async () => undefined,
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
    const { opts, provedor } = montar({ reservarTeto: async () => false });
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
    const { opts } = montar({ reservarTeto: async () => false });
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
    const a = montar(
      { resolverHost: async () => "203.0.113.9" },
      { provider: "meuprov", baseUrl: "https://llm.cliente.example/" },
    );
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

describe("D17 — teto: reserva atômica", () => {
  it("reserva antes de chamar, troca pelo custo real e libera quando o provedor falha", async () => {
    const reservas: number[] = [];
    const liberadas: number[] = [];
    const reservadoNoUso: number[] = [];
    const { opts, provedor } = montar({
      reservarTeto: async (u) => (reservas.push(u), true),
      liberarTeto: async (u) => void liberadas.push(u),
      registrarUso: async (_u, r) => void reservadoNoUso.push(r),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValueOnce(resposta(200, openaiOk));
    expect(await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).toMatchObject({
      ok: true,
    });
    expect(reservas).toHaveLength(1);
    expect(reservas[0]).toBeGreaterThan(0);
    expect(reservadoNoUso).toEqual(reservas);
    expect(liberadas).toEqual([]);
    provedor.mockResolvedValueOnce(resposta(500, {}));
    expect(await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).toMatchObject({
      ok: false,
    });
    expect(liberadas).toEqual([reservas[1]]);
  });
  it("chamadas concorrentes: só as que cabem na reserva atômica chegam ao provedor", async () => {
    let livre = 2;
    const { opts, provedor } = montar({
      reservarTeto: async () => (livre > 0 ? (livre--, true) : false),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockImplementation(async () => resposta(200, openaiOk));
    const rs = await Promise.all(
      [1, 2, 3, 4].map(() => gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })),
    );
    expect(rs.filter((r) => r.ok)).toHaveLength(2);
    expect(provedor).toHaveBeenCalledTimes(2);
  });
  it("a estimativa cresce com o pedido e usa o limite de saída", () => {
    const p = { input: 2, output: 8, cache_read: 1, cache_write: 3 };
    expect(custoMaximoEstimado(p, "anthropic", 3000)).toBeGreaterThan(
      custoMaximoEstimado(p, "anthropic", 30),
    );
    expect(custoMaximoEstimado(p, "openai", 0)).toBeCloseTo((16384 * 8) / 1e6, 6);
  });
  it("redirect nunca é seguido (a chave iria a outro host)", async () => {
    const { opts, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValue(resposta(200, openaiOk));
    await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(provedor.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
  });
});

describe("D17 — provedor customizado: IP fixado (SEGINFO M2)", () => {
  const custom = { provider: "azure", baseUrl: "https://llm.cliente.example/" };
  it("recusa quando o host resolve para rede interna, sem chamar o provedor", async () => {
    const { opts, provedor } = montar(
      {
        resolverHost: async () => {
          throw new Error("interno");
        },
      },
      custom,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: false, codigo: "offline_host_inseguro" });
    expect(provedor).not.toHaveBeenCalled();
  });
  it("sem resolvedor injetado: recusa (falha fechado)", async () => {
    const { opts, provedor } = montar({}, custom);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    expect(await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" })).toMatchObject({
      codigo: "offline_host_inseguro",
    });
    expect(provedor).not.toHaveBeenCalled();
  });
  it("resolve UMA vez e o fetch conecta só no IP verificado (servername = hostname), sem seguir redirect", async () => {
    const chamadas: Array<Record<string, unknown>> = [];
    const req = ((o: Record<string, unknown>, cb: (res: unknown) => void) => {
      chamadas.push(o);
      const res = {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        on: (ev: string, fn: (c?: Buffer) => void) => {
          if (ev === "data") queueMicrotask(() => fn(Buffer.from(JSON.stringify(openaiOk))));
          if (ev === "end") setTimeout(() => fn(), 0);
        },
        resume: () => undefined,
        destroy: () => undefined,
      };
      return { on: () => undefined, write: () => undefined, end: () => cb(res) };
    }) as never;
    const resolver = vi.fn(async () => "203.0.113.9");
    const { opts } = montar(
      { resolverHost: resolver, requestImpl: req, fetchImpl: undefined },
      custom,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    const r = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    expect(r).toMatchObject({ ok: true });
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith("llm.cliente.example");
    expect(chamadas[0]).toMatchObject({
      host: "203.0.113.9",
      servername: "llm.cliente.example",
      path: "/v1/chat/completions",
    });
  });
  it("criarFetchFixado: 3xx vira erro e destino fora do host é recusado", async () => {
    const req = ((_o: unknown, cb: (res: unknown) => void) => ({
      on: () => undefined,
      write: () => undefined,
      end: () =>
        cb({
          statusCode: 302,
          headers: { location: "https://interno.local/" },
          resume: () => undefined,
          on: () => undefined,
        }),
    })) as never;
    const f = criarFetchFixado("203.0.113.9", "llm.cliente.example", req);
    await expect(
      f("https://llm.cliente.example/x", { method: "POST", body: "{}" }),
    ).rejects.toThrow("redirect");
    await expect(f("https://outro.example/x", { method: "POST" })).rejects.toThrow(
      "host verificado",
    );
  });
});

describe("D17 — a api_key do provedor nunca sai da fronteira do gateway", () => {
  it("nem no resultado, nem no uso do outbox/ai_runs, nem nas mensagens de erro (mesmo se o provedor a ecoar)", async () => {
    const { opts, usos, provedor } = montar();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => resposta(503, {})),
    );
    provedor.mockResolvedValueOnce(resposta(200, openaiOk));
    const ok = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    provedor.mockResolvedValueOnce(resposta(401, { error: `chave ${CHAVE} inválida` }));
    const falha = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    provedor.mockRejectedValueOnce(new Error(`ECONNRESET ${CHAVE}`));
    const rede = await gerarTextoViaGateway(opts, { taskType: "t", prompt: "p" });
    for (const v of [ok, falha, rede, usos]) expect(JSON.stringify(v)).not.toContain(CHAVE);
    expect(usos).toHaveLength(1);
    expect(Object.keys(usos[0]!)).not.toContain("apiKey");
  });
});
