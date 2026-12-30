import { afterEach, describe, expect, it, vi } from "vitest";
import { comTeto } from "./cmsaas-substituto.js";
import {
  chatViaGateway,
  gerarTextoViaGateway,
  transcreverViaGateway,
  gerarEmbeddingsViaGateway,
  GatewayIndisponivelError,
  GatewayConflitoDeIdempotenciaError,
  chaveDoPasso,
  type GatewayOptions,
} from "../src/gateway.js";

/**
 * D16 do plano (`docs/cdc/14-integracao-cmcrm.md`, decisão do dono em 23/08/2026) — falha do
 * proxy é HÍBRIDA por natureza da chamada: síncrona recusa com mensagem clara (nunca lança);
 * assíncrona propaga (lança), porque quem chama é uma Activity do Temporal e é o retry dele
 * que deve decidir, não este arquivo.
 *
 * Zero teste cobria este arquivo até esta fase — a suíte de `agent-runtime.ts` exercitava o
 * gateway só pelo lado assíncrono, por tabela. Aqui os dois lados são provados diretamente,
 * e o que se prova especificamente é o CONTRATO: `ok:false` nunca escapa como exceção no
 * síncrono, e uma exceção nunca escapa como `ok:false` no assíncrono.
 */

/** Saldo de mentira, sempre concedido: a reserva real é provada contra o banco, na API. */
const reservarSaldo: GatewayOptions["reservarSaldo"] = async () => ({
  liquidar: async () => {},
  cancelar: async () => {},
  marcarIncerta: async () => {},
});

const baseSincrono: GatewayOptions = {
  reservarSaldo,
  baseUrl: "https://saasmanager-01",
  apiKey: "chave-de-teste",
  natureza: "sincrono",
};
const baseAssincrono: GatewayOptions = {
  reservarSaldo,
  baseUrl: "https://saasmanager-01",
  apiKey: "chave-de-teste",
  natureza: "assincrono",
};

function respostaErro(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ success: false, ...body }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("D16 — comportamento em falha, híbrido por natureza da chamada", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("síncrono: o CMSaaS recusa (401) e o gateway devolve {ok:false}, NUNCA lança", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(async () =>
          respostaErro(401, { code: "provider_error", message: "credencial inválida" }),
        ),
      ),
    );

    const resultado = await gerarTextoViaGateway(baseSincrono, {
      taskType: "copiloto",
      provider: "openai",
      model: "gpt-4o",
      prompt: "oi",
    });

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      // A mensagem é a que um usuário parado na tela consegue ler — não o JSON cru do provedor.
      expect(resultado.motivo).toMatch(/administrador|credencial/i);
    }
  });

  it("assíncrono: a MESMA recusa (401) LANÇA GatewayIndisponivelError, com a causa preservada", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(async () =>
          respostaErro(401, { code: "provider_error", message: "credencial inválida" }),
        ),
      ),
    );

    await expect(
      gerarTextoViaGateway(baseAssincrono, {
        taskType: "sistema:briefing-reuniao",
        provider: "openai",
        model: "gpt-4o",
        prompt: "oi",
      }),
    ).rejects.toBeInstanceOf(GatewayIndisponivelError);
  });

  it("síncrono: falha de REDE (CMSaaS fora do ar) também devolve {ok:false}, não deixa a exceção crua vazar", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(async () => {
          throw new TypeError("fetch failed");
        }),
      ),
    );

    const resultado = await gerarTextoViaGateway(baseSincrono, {
      taskType: "copiloto",
      provider: "openai",
      model: "gpt-4o",
      prompt: "oi",
    });

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.codigo).toBe("network");
      expect(resultado.motivo).toMatch(/indispon[ií]vel/i);
    }
  });

  it("assíncrono: a mesma falha de rede LANÇA, para o retry do Temporal cuidar", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(async () => {
          throw new TypeError("fetch failed");
        }),
      ),
    );

    await expect(
      gerarTextoViaGateway(baseAssincrono, {
        taskType: "copiloto",
        provider: "openai",
        model: "gpt-4o",
        prompt: "oi",
      }),
    ).rejects.toBeInstanceOf(GatewayIndisponivelError);
  });

  it("NENHUM dos dois caminhos cai na chave própria — não existe fallback silencioso aqui", () => {
    // Este é um teste de leitura de código, deliberadamente: a garantia é estrutural (o arquivo
    // não importa nada de `ai_credentials`/`process.env.OPENAI_API_KEY`), não comportamental —
    // um teste de comportamento não consegue provar a AUSÊNCIA de um caminho que ninguém
    // exercitou por engano.
    const fonte = gerarTextoViaGateway.toString() + chatViaGateway.toString();
    expect(fonte).not.toMatch(/OPENAI_API_KEY|ai_credentials/);
  });
});

describe("sucesso: cada função extrai o campo certo da resposta do proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gerarTextoViaGateway lê text/input_tokens/output_tokens", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                success: true,
                text: "olá",
                input_tokens: 10,
                output_tokens: 5,
                billed_cost_usd: 0.001,
              }),
              { status: 200 },
            ),
        ),
      ),
    );
    const r = await gerarTextoViaGateway(baseAssincrono, {
      taskType: "copiloto",
      provider: "openai",
      model: "gpt-4o",
      prompt: "oi",
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.dados.text).toBe("olá");
      expect(r.dados.inputTokens).toBe(10);
      expect(r.custoCobradoUsd).toBeCloseTo(0.001, 6);
    }
  });

  it("transcreverViaGateway lê text/audio_seconds", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                success: true,
                text: "transcrição",
                audio_seconds: 42,
                billed_cost_usd: 0.01,
              }),
              { status: 200 },
            ),
        ),
      ),
    );
    const r = await transcreverViaGateway(baseAssincrono, {
      taskType: "sistema:transcricao-reuniao",
      provider: "openai",
      model: "whisper-1",
      mimeType: "audio/wav",
      base64Data: "AAAA",
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.dados.text).toBe("transcrição");
      expect(r.dados.audioSeconds).toBe(42);
    }
  });

  it("gerarEmbeddingsViaGateway lê vectors na ordem devolvida, e não chama a rede para lista vazia", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            vectors: [
              [1, 2],
              [3, 4],
            ],
            input_tokens: 8,
            billed_cost_usd: 0.0001,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", comTeto(fetchMock));

    const vazio = await gerarEmbeddingsViaGateway(baseAssincrono, {
      taskType: "sistema:embeddings-documento",
      provider: "openai",
      model: "text-embedding-3-small",
      texts: [],
    });
    expect(vazio.ok).toBe(true);
    if (vazio.ok) expect(vazio.dados.vectors).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    const r = await gerarEmbeddingsViaGateway(baseAssincrono, {
      taskType: "sistema:embeddings-documento",
      provider: "openai",
      model: "text-embedding-3-small",
      texts: ["a", "b"],
    });
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.dados.vectors).toEqual([
        [1, 2],
        [3, 4],
      ]);
  });

  it("a atribuição (D12) viaja no corpo só quando presente, e nunca como null explícito", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          JSON.stringify({
            success: true,
            text: "ok",
            input_tokens: 1,
            output_tokens: 1,
            billed_cost_usd: 0,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", comTeto(fetchMock));

    await gerarTextoViaGateway(
      baseAssincrono,
      { taskType: "copiloto", provider: "openai", model: "gpt-4o", prompt: "oi" },
      { actorRef: "Maria Silva", agentKey: "copiloto", triggerType: "user" },
    );
    const corpo = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(corpo.actor_ref).toBe("Maria Silva");
    expect(corpo.agent_key).toBe("copiloto");

    await gerarTextoViaGateway(
      baseAssincrono,
      { taskType: "copiloto", provider: "openai", model: "gpt-4o", prompt: "oi" },
      { actorRef: null, agentKey: null, triggerType: null },
    );
    const corpoSemAtribuicao = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(corpoSemAtribuicao).not.toHaveProperty("actor_ref");
    expect(corpoSemAtribuicao).not.toHaveProperty("agent_key");
  });

  it("schema (Structured Outputs, P5-2A) viaja no corpo de generate-json só quando presente", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          JSON.stringify({
            success: true,
            text: "{}",
            input_tokens: 1,
            output_tokens: 1,
            billed_cost_usd: 0,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", comTeto(fetchMock));

    await gerarTextoViaGateway(baseAssincrono, {
      taskType: "sistema:ocr-cnpj",
      prompt: "oi",
      json: true,
      schema: { name: "cnpj_extraction", schema: { type: "object" }, strict: true },
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/generate-json$/);
    const corpo = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(corpo.schema).toEqual({
      name: "cnpj_extraction",
      schema: { type: "object" },
      strict: true,
    });

    const semSchema = await gerarTextoViaGateway(baseAssincrono, {
      taskType: "sistema:briefing-reuniao",
      prompt: "oi",
      json: true,
    });
    const corpoSemSchema = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(corpoSemSchema).not.toHaveProperty("schema");
    expect(semSchema.ok).toBe(true);
  });
});

/**
 * Obra "Cobrança de IA à prova de reenvio", fase 1. O proxy do CMSaaS vai reservar a
 * `Idempotency-Key` antes de chamar o fornecedor e responder 409 a repetição. Do lado de cá:
 * a MESMA chave em toda tentativa da mesma chamada lógica, e 409 como erro definitivo.
 */
describe("Idempotency-Key — uma chave por chamada lógica, 409 definitivo", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Mesma regra do retry do Temporal: retenta qualquer erro, EXCETO os marcados `nonRetryable`.
  async function comRetryDoTemporal<T>(
    maxTentativas: number,
    tentar: () => Promise<T>,
  ): Promise<T> {
    let ultimo: unknown;
    for (let i = 0; i < maxTentativas; i += 1) {
      try {
        return await tentar();
      } catch (erro) {
        ultimo = erro;
        if ((erro as { nonRetryable?: boolean }).nonRetryable) throw erro;
      }
    }
    throw ultimo;
  }

  it("2 tentativas da mesma chamada levam a MESMA chave; o 409 NÃO gera nova tentativa", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respostaErro(502, { code: "provider_error", message: "fora do ar" }))
      .mockResolvedValueOnce(
        respostaErro(409, { code: "idempotency_conflict", message: "chave já vista" }),
      )
      .mockResolvedValue(respostaErro(500, { code: "nao_deveria_chamar" }));
    vi.stubGlobal("fetch", comTeto(fetchMock));

    // A chave é gerada UMA vez, antes da Activity, e vai no input — igual em toda tentativa.
    const opts: GatewayOptions = {
      ...baseAssincrono,
      idempotencyKey: "0b0f6c1e-3d2a-4c55-9a47-1c2d3e4f5a6b",
    };

    await expect(
      comRetryDoTemporal(5, () =>
        gerarTextoViaGateway(opts, { taskType: "sistema:briefing-reuniao", prompt: "oi" }),
      ),
    ).rejects.toBeInstanceOf(GatewayConflitoDeIdempotenciaError);

    expect(fetchMock).toHaveBeenCalledTimes(2); // 502 (retentado) + 409 (definitivo): nada depois
    const chaves = fetchMock.mock.calls.map(
      (c) => (c[1]?.headers as Record<string, string>)["Idempotency-Key"],
    );
    expect(chaves).toEqual([
      "0b0f6c1e-3d2a-4c55-9a47-1c2d3e4f5a6b",
      "0b0f6c1e-3d2a-4c55-9a47-1c2d3e4f5a6b",
    ]);
  });

  it("o 409 é GatewayIndisponivelError com nonRetryable e código próprio", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async () => respostaErro(409, { code: "x", message: "y" }))),
    );
    const erro = await gerarTextoViaGateway(baseAssincrono, { taskType: "t", prompt: "oi" }).catch(
      (e) => e,
    );
    expect(erro).toBeInstanceOf(GatewayIndisponivelError);
    expect(erro.nonRetryable).toBe(true);
    expect(erro.httpStatus).toBe(409);
    expect(erro.codigo).toBe("idempotency_conflict");
  });

  it("síncrono: 409 devolve {ok:false} legível, sem lançar", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async () => respostaErro(409, { code: "x", message: "y" }))),
    );
    const r = await gerarTextoViaGateway(baseSincrono, { taskType: "t", prompt: "oi" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.httpStatus).toBe(409);
  });

  it("sem chave informada, cada chamada manda uma chave própria (cabeçalho é sempre enviado)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      respostaErro(500, { code: "x" }),
    );
    vi.stubGlobal("fetch", comTeto(fetchMock));
    await gerarTextoViaGateway(baseSincrono, { taskType: "t", prompt: "a" });
    await gerarTextoViaGateway(baseSincrono, { taskType: "t", prompt: "b" });
    const [a, b] = fetchMock.mock.calls.map(
      (c) => (c[1]?.headers as Record<string, string>)["Idempotency-Key"],
    );
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
  });

  it("a chave nunca leva o conteúdo: não aparece no corpo nem deriva dele", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      respostaErro(500, { code: "x" }),
    );
    vi.stubGlobal("fetch", comTeto(fetchMock));
    await gerarTextoViaGateway(
      { ...baseSincrono, idempotencyKey: "k-1" },
      { taskType: "t", prompt: "segredo da pergunta" },
    );
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).not.toContain("k-1");
  });

  it("chaveDoPasso: estável para o mesmo (base, passo), distinta entre passos, UUID válido", () => {
    const base = "0b0f6c1e-3d2a-4c55-9a47-1c2d3e4f5a6b";
    expect(chaveDoPasso(base, 0)).toBe(chaveDoPasso(base, 0));
    expect(chaveDoPasso(base, 0)).not.toBe(chaveDoPasso(base, 1));
    expect(chaveDoPasso(base, 0)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(chaveDoPasso(undefined, 0)).toBeUndefined();
  });
});

/**
 * Parecer jurídico, questão 20 (22/12/2026): sem a plataforma não há IA. Cada cenário registra TODA
 * URL chamada; qualquer destino fora do ai-proxy reprova.
 */
describe("N013 desligado — nada sai para destino direto", () => {
  afterEach(() => vi.unstubAllGlobals());
  const chave = "11111111-1111-4111-8111-111111111111";
  const pedido = { taskType: "copiloto", prompt: "conteúdo fictício" };
  const cenarios: Array<[string, () => Promise<Response>]> = [
    ["queda", async () => Promise.reject(new TypeError("fetch failed"))],
    [
      "lentidão (tempo esgotado)",
      async () => Promise.reject(new DOMException("t", "TimeoutError")),
    ],
    ["lentidão (504)", async () => respostaErro(504, { code: "timeout" })],
    ["indisponibilidade (503)", async () => respostaErro(503, { code: "unavailable" })],
    ["recusa (403)", async () => respostaErro(403, { code: "forbidden", message: "recusado" })],
    [
      "resposta parcial (corpo cortado)",
      async () => new Response('{"success":tr', { status: 200 }),
    ],
    [
      "resposta parcial (conexão cai no meio)",
      async () =>
        new Response(new ReadableStream({ start: (c) => c.error(new Error("socket")) }), {
          status: 200,
        }),
    ],
  ];

  it.each(cenarios)("%s: falha, uma única tentativa, só o ai-proxy", async (_nome, responder) => {
    const fetchFalso = vi.fn((..._a: unknown[]) => responder());
    vi.stubGlobal("fetch", comTeto(fetchFalso));
    const r = await gerarTextoViaGateway({ ...baseSincrono, idempotencyKey: chave }, pedido);
    expect(r.ok).toBe(false);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(fetchFalso.mock.calls.map((c) => c[0])).toEqual([
      "https://saasmanager-01/api/ai-proxy/generate-text",
    ]);
  });

  it("queda diz na tela que nada foi a outro destino e que o CRM segue", async () => {
    vi.stubGlobal(
      "fetch",
      comTeto(vi.fn(async () => Promise.reject(new TypeError("fetch failed")))),
    );
    const r = await gerarTextoViaGateway(baseSincrono, pedido);
    expect(!r.ok && r.motivo).toMatch(/Nada foi enviado a outro destino.*CRM segue funcionando/);
  });

  it("reenvio: mesma Idempotency-Key, mesmo destino, e o 409 encerra sem segunda cobrança", async () => {
    const vistas: Array<[string, string]> = [];
    const respostas = [
      () => Promise.reject(new TypeError("caiu")),
      async () => respostaErro(409, {}),
    ];
    vi.stubGlobal(
      "fetch",
      comTeto(
        vi.fn((url: string, init: RequestInit) => {
          vistas.push([url, (init.headers as Record<string, string>)["Idempotency-Key"]!]);
          return respostas[vistas.length - 1]!();
        }),
      ),
    );
    const opts = { ...baseAssincrono, idempotencyKey: chave };
    await expect(gerarTextoViaGateway(opts, pedido)).rejects.toThrow(GatewayIndisponivelError);
    await expect(gerarTextoViaGateway(opts, pedido)).rejects.toThrow(
      GatewayConflitoDeIdempotenciaError,
    );
    expect(vistas).toEqual([vistas[0], vistas[0]]);
    expect(vistas[0]).toEqual(["https://saasmanager-01/api/ai-proxy/generate-text", chave]);
  });
});
