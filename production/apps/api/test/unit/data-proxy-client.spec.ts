import { Logger } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CnpjLookupNotFoundError,
  CnpjLookupUnavailableError,
  fetchCnpjFromDataProxy,
} from "../../src/modules/cnpj-enrichment/data-proxy.client.js";

/**
 * obra do roadmap, Fase 2, TAREFA X2 — cliente único do data-proxy do CMSaaS, no lugar da
 * BrasilAPI direta (`brasilapi.client.ts`, removido nesta tarefa). Cobre os três estados do
 * contrato (`found`/`not_found`/`unavailable`), o CMSaaS inalcançável (rede/timeout) e o
 * `Retry-After` — ponto 3 e PROVA da missão X2. Mesma instrumentação da TAREFA X1 (hash do
 * CNPJ, nunca em claro), vocabulário de `outcome` atualizado para o do próprio proxy.
 */

const CNPJ_VALIDO = "11222333000181";
const DEPS = { baseUrl: "https://cmsaas.exemplo.invalido", apiKey: "chave-de-teste" };

function proxyResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function foundBody(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    success: true,
    status: "found",
    cnpj: CNPJ_VALIDO,
    dataset: "cadastro",
    fields: {
      razao_social: {
        value: "Empresa Teste",
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      nome_fantasia: { value: null, provider: "opencnpj", fetched_at: "2026-10-28T15:23:55.432Z" },
      situacao_cadastral: {
        value: "Ativa",
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      capital_social: {
        value: "1.000,00",
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      matriz_filial: {
        value: "Matriz",
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      telefones: {
        value: [{ ddd: "11", numero: "999999999", is_fax: false }],
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      qsa: {
        value: [
          {
            nome_socio: "Sócio Teste",
            cnpj_cpf_socio: "***123456**",
            qualificacao_socio: "Diretor",
            data_entrada_sociedade: "2020-01-01",
            faixa_etaria: "31 a 40 anos",
            identificador_socio: "Pessoa Física",
            codigo_pais: "",
            pais: { codigo: "", descricao: "" },
            nome_representante: "",
            qualificacao_representante: { codigo: "00", descricao: "Não informada" },
          },
        ],
        provider: "opencnpj",
        fetched_at: "2026-10-28T15:23:55.432Z",
      },
      ...overrides,
    },
    served_from_cache: true,
    stale: false,
  };
}

describe("fetchCnpjFromDataProxy — TAREFA X2", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    logSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("found: mapeia os campos do proxy e grava provider/observedAt reais", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => proxyResponse(200, foundBody())),
    );

    const result = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS, { organizationId: "org-1" });

    expect(result.legalName).toBe("Empresa Teste");
    expect(result.registrationStatus).toBe("Ativa");
    expect(result.branchType).toBe("matriz");
    expect(result.shareCapital).toBe(1000);
    expect(result.phones).toEqual(["11999999999"]);
    expect(result.partners).toHaveLength(1);
    expect(result.partners[0]!.kind).toBe("pessoa-fisica");
    expect(result.source).toBe("brasilapi");
    expect(result.provider).toBe("opencnpj");
    expect(result.observedAt).toBe("2026-10-28T15:23:55.432Z");
    // Campo que o proxy não devolve hoje: ausente, nunca inventado.
    expect(result.legalNatureCode).toBeNull();
    expect(result.taxRegimeHistory).toEqual([]);

    const fields = logSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(fields.event).toBe("data_proxy_call");
    expect(fields.outcome).toBe("found");
    expect(fields.provider).toBe("opencnpj");
    expect(fields.organizationId).toBe("org-1");
    expect(fields.cnpjHash).not.toBe(CNPJ_VALIDO);
    expect(JSON.stringify(fields)).not.toContain(CNPJ_VALIDO);
  });

  it("capital_social em formato BR (vírgula decimal, ponto de milhar) é convertido corretamente", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(
          200,
          foundBody({
            capital_social: {
              value: "205.431.960.490,52",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
          }),
        ),
      ),
    );

    const result = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS);
    expect(result.shareCapital).toBeCloseTo(205431960490.52, 2);
  });

  it("not_found: lança CnpjLookupNotFoundError, nunca confundido com indisponível", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(200, {
          success: true,
          status: "not_found",
          cnpj: CNPJ_VALIDO,
          as_of: "2026-10-28T00:00:00Z",
        }),
      ),
    );

    await expect(fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS)).rejects.toThrow(
      CnpjLookupNotFoundError,
    );
    const fields = logSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(fields.outcome).toBe("not_found");
  });

  it("unavailable explícito do proxy: nunca aparece como não encontrado nem vazio", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(200, {
          success: true,
          status: "unavailable",
          as_of: "2026-10-28T00:00:00Z",
          reason: "all_providers_failed",
        }),
      ),
    );

    const erro = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS).catch((e) => e);
    expect(erro).toBeInstanceOf(CnpjLookupUnavailableError);
    expect((erro as Error).message).toContain("indisponível agora");
    const fields = logSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(fields.outcome).toBe("unavailable");
  });

  it("CMSaaS inalcançável (5xx): unavailable, respeita Retry-After sem retry automático", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(503, { success: false, code: "upstream_down" }, { "Retry-After": "30" }),
      ),
    );

    const erro = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS).catch((e) => e);
    expect(erro).toBeInstanceOf(CnpjLookupUnavailableError);
    expect((erro as CnpjLookupUnavailableError).retryAfter).toBe("30");
    // Uma única chamada — nenhum retry automático em rajada.
    expect((global.fetch as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });

  it("429 do CMSaaS: unavailable, Retry-After preservado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(429, { success: false, code: "rate_limited" }, { "Retry-After": "5" }),
      ),
    );

    const erro = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS).catch((e) => e);
    expect(erro).toBeInstanceOf(CnpjLookupUnavailableError);
    expect((erro as CnpjLookupUnavailableError).retryAfter).toBe("5");
  });

  it("falha de rede (fetch rejeita): unavailable, httpStatus null no log", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );

    await expect(fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS)).rejects.toThrow(
      CnpjLookupUnavailableError,
    );
    const fields = logSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(fields.outcome).toBe("unavailable");
    expect(fields.httpStatus).toBeNull();
  });

  it("sem chave de instalação configurada: unavailable, nunca tenta a rede", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(
      fetchCnpjFromDataProxy(CNPJ_VALIDO, { baseUrl: DEPS.baseUrl, apiKey: "" }),
    ).rejects.toThrow(CnpjLookupUnavailableError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
