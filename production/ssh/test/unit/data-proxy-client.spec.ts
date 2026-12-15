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
      // TAREFA X2B: chaves já achatadas pela X2S (obra-f2/x2s, 3be2f9a) — ver
      // /tmp/obra-f2/X2S-campos.md, linha "partners[]".
      qsa: {
        value: [
          {
            name: "Sócio Teste",
            document: "***123456**",
            qualification: "Diretor",
            country: null,
            kind: "Pessoa Física",
            joinedOn: "2020-01-01",
            ageRange: "31 a 40 anos",
            legalRepresentativeName: null,
            legalRepresentativeQualification: null,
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
    expect(result.partners[0]!.name).toBe("Sócio Teste");
    expect(result.partners[0]!.document).toBe("***123456**");
    expect(result.partners[0]!.qualification).toBe("Diretor");
    expect(result.partners[0]!.kind).toBe("pessoa-fisica");
    expect(result.source).toBe("brasilapi");
    expect(result.provider).toBe("opencnpj");
    expect(result.observedAt).toBe("2026-10-28T15:23:55.432Z");
    // Campo cuja chave o proxy não devolveu NESTA resposta (TAREFA X2B): ausente, nunca
    // inventado — mesmo comportamento para qualquer um dos 10 campos novos.
    expect(result.cnaeDescription).toBeNull();
    expect(result.cnaeSecondary).toEqual([]);
    expect(result.registrationStatusReason).toBeNull();
    expect(result.legalNatureCode).toBeNull();
    expect(result.companySizeCode).toBeNull();
    expect(result.municipalityIbgeCode).toBeNull();
    expect(result.simplesStatus).toBeNull();
    expect(result.meiStatus).toBeNull();
    expect(result.taxRegimeHistory).toEqual([]);

    const fields = logSpy.mock.calls[0]![0] as Record<string, unknown>;
    expect(fields.event).toBe("data_proxy_call");
    expect(fields.outcome).toBe("found");
    expect(fields.provider).toBe("opencnpj");
    expect(fields.organizationId).toBe("org-1");
    expect(fields.cnpjHash).not.toBe(CNPJ_VALIDO);
    expect(JSON.stringify(fields)).not.toContain(CNPJ_VALIDO);
  });

  it("found com os 10 campos que a X2S (CMSaaS, obra-f2/x2s) passou a emitir: mapeados 1:1, nenhum inventado — TAREFA X2B", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        proxyResponse(
          200,
          foundBody({
            logradouro: {
              value: "Av. Teste",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            municipio: {
              value: "São Paulo",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            cnae_principal_descricao: {
              value: "Extração de petróleo e gás natural",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            cnaes_secundarios: {
              value: [{ codigo: "4681801", descricao: "Comércio por grosso de combustíveis" }],
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            motivo_situacao_cadastral: {
              value: "SEM MOTIVO",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            codigo_natureza_juridica: {
              value: "2038",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            codigo_porte: {
              value: "05",
              provider: "minhareceita",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            complemento: {
              value: "ANDAR 10",
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            codigo_municipio_ibge: {
              value: "3304557",
              provider: "minhareceita",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            simples_optante: {
              value: false,
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            mei_optante: {
              value: false,
              provider: "opencnpj",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
            regime_tributario: {
              value: [{ ano: 2025, forma_tributacao: "Lucro Real" }],
              provider: "minhareceita",
              fetched_at: "2026-10-28T15:23:55.432Z",
            },
          }),
        ),
      ),
    );

    const result = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS);

    expect(result.cnaeDescription).toBe("Extração de petróleo e gás natural");
    expect(result.cnaeSecondary).toEqual([
      { code: "4681801", description: "Comércio por grosso de combustíveis" },
    ]);
    expect(result.registrationStatusReason).toBe("SEM MOTIVO");
    expect(result.legalNatureCode).toBe("2038");
    expect(result.companySizeCode).toBe("05");
    expect(result.address?.complement).toBe("ANDAR 10");
    expect(result.municipalityIbgeCode).toBe("3304557");
    // false é um valor REAL (optante=não), não ausência — não pode virar null por engano.
    expect(result.simplesStatus).toEqual({ optIn: false, optInDate: null, exclusionDate: null });
    expect(result.meiStatus).toEqual({ optIn: false, optInDate: null, exclusionDate: null });
    expect(result.taxRegimeHistory).toEqual([{ year: 2025, taxationMethod: "Lucro Real" }]);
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

  it("falha de rede (fetch rejeita): mensagem ao cliente é fixa, causa real (err.message) só no log — achado Médio #1 da revisão de segurança da Fase 2 (TAREFA X2C)", async () => {
    const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED cmsaas-interno.ts.net:443");
      }),
    );

    const erro = await fetchCnpjFromDataProxy(CNPJ_VALIDO, DEPS).catch((e) => e);

    expect(erro).toBeInstanceOf(CnpjLookupUnavailableError);
    // Nunca o err.message cru (hostname/porta/causa de conexão) na mensagem que o
    // AllExceptionsFilter manda ao cliente — nos dois caminhos (público e autenticado), porque
    // os dois chamam o MESMO fetchCnpjFromDataProxy.
    expect((erro as Error).message).not.toContain("ECONNREFUSED");
    expect((erro as Error).message).not.toContain("cmsaas-interno.ts.net");
    expect((erro as Error).message).toBe(
      "o enriquecimento de CNPJ está indisponível agora — tente novamente em instantes",
    );
    // A causa real continua acessível, só que no log do servidor.
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("connect ECONNREFUSED cmsaas-interno.ts.net:443"),
    );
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
