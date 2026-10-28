import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatViaGateway,
  gerarTextoViaGateway,
  transcreverViaGateway,
  gerarEmbeddingsViaGateway,
  GatewayIndisponivelError,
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

const baseSincrono: GatewayOptions = {
  baseUrl: "https://saasmanager-01",
  apiKey: "chave-de-teste",
  natureza: "sincrono",
};
const baseAssincrono: GatewayOptions = {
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
      vi.fn(async () =>
        respostaErro(401, { code: "provider_error", message: "credencial inválida" }),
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
      vi.fn(async () =>
        respostaErro(401, { code: "provider_error", message: "credencial inválida" }),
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
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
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
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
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
    vi.stubGlobal("fetch", fetchMock);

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
    vi.stubGlobal("fetch", fetchMock);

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
    vi.stubGlobal("fetch", fetchMock);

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
