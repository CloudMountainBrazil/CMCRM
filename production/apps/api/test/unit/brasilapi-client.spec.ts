import { Logger } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CnpjLookupNotFoundError,
  CnpjLookupUpstreamError,
  fetchCnpjFromBrasilApi,
} from "../../src/modules/cnpj-enrichment/brasilapi.client.js";

/**
 * obra do roadmap, Fase 1, TAREFA X1 — instrumentação do único ponto real de chamada à
 * BrasilAPI. Cobre só o que X1 pede: o registro estruturado por chamada (instalação,
 * fornecedor, CNPJ como hash — nunca em claro —, sucesso/erro/429, latência), sem mudar o
 * comportamento real da consulta (mesmos erros, nas mesmas condições, de antes da instrumentação).
 */

const CNPJ_VALIDO = "11222333000181";

function brasilApiResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function minimalBody() {
  return {
    razao_social: "Empresa Teste",
    nome_fantasia: null,
    cnae_fiscal: 6201500,
    cnae_fiscal_descricao: "Desenvolvimento de programas",
    cnaes_secundarios: [],
    descricao_situacao_cadastral: "ATIVA",
    situacao_cadastral: 2,
    data_situacao_cadastral: "2020-01-01",
    motivo_situacao_cadastral: 0,
    descricao_motivo_situacao_cadastral: null,
    descricao_identificador_matriz_filial: "MATRIZ",
    identificador_matriz_filial: 1,
    natureza_juridica: "Sociedade Empresária Limitada",
    codigo_natureza_juridica: 206,
    porte: "DEMAIS",
    codigo_porte: 5,
    logradouro: "Rua Teste",
    numero: "1",
    complemento: null,
    bairro: "Centro",
    municipio: "São Paulo",
    uf: "SP",
    cep: "01000000",
    codigo_municipio_ibge: 3550308,
    capital_social: 1000,
    ddd_telefone_1: "",
    ddd_telefone_2: "",
    email: null,
    data_inicio_atividade: "2020-01-01",
    opcao_pelo_simples: null,
    data_opcao_pelo_simples: null,
    data_exclusao_do_simples: null,
    opcao_pelo_mei: null,
    data_opcao_pelo_mei: null,
    data_exclusao_do_mei: null,
    regime_tributario: [],
    qsa: [],
  };
}

describe("fetchCnpjFromBrasilApi — instrumentação (TAREFA X1)", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    logSpy.mockRestore();
  });

  it("registra sucesso com instalação, hash do CNPJ (nunca em claro) e latência", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => brasilApiResponse(200, minimalBody())),
    );

    await fetchCnpjFromBrasilApi(CNPJ_VALIDO, { organizationId: "org-123" });

    expect(logSpy).toHaveBeenCalledTimes(1);
    const fields = logSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(fields.event).toBe("brasilapi_call");
    expect(fields.provider).toBe("brasilapi");
    expect(fields.organizationId).toBe("org-123");
    expect(fields.outcome).toBe("sucesso");
    expect(fields.httpStatus).toBe(200);
    expect(typeof fields.latencyMs).toBe("number");
    expect(fields.cnpjHash).toBeTypeOf("string");
    expect(fields.cnpjHash).not.toBe(CNPJ_VALIDO);
    expect(JSON.stringify(fields)).not.toContain(CNPJ_VALIDO);
  });

  it("o hash do CNPJ é estável para o mesmo CNPJ e muda para um CNPJ diferente", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => brasilApiResponse(200, minimalBody())),
    );

    await fetchCnpjFromBrasilApi(CNPJ_VALIDO);
    const primeiroHash = (logSpy.mock.calls[0][0] as Record<string, unknown>).cnpjHash;

    await fetchCnpjFromBrasilApi(CNPJ_VALIDO);
    const segundoHash = (logSpy.mock.calls[1][0] as Record<string, unknown>).cnpjHash;
    expect(segundoHash).toBe(primeiroHash);

    await fetchCnpjFromBrasilApi("11222333000262");
    const terceiroHash = (logSpy.mock.calls[2][0] as Record<string, unknown>).cnpjHash;
    expect(terceiroHash).not.toBe(primeiroHash);
  });

  it("organizationId ausente é registrado como null, nunca omitido ou undefined", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => brasilApiResponse(200, minimalBody())),
    );

    await fetchCnpjFromBrasilApi(CNPJ_VALIDO);

    const fields = logSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(fields.organizationId).toBeNull();
  });

  it("404 registra outcome nao_encontrado e continua lançando CnpjLookupNotFoundError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => brasilApiResponse(404, { message: "não encontrado" })),
    );

    await expect(fetchCnpjFromBrasilApi(CNPJ_VALIDO)).rejects.toThrow(CnpjLookupNotFoundError);

    const fields = logSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(fields.outcome).toBe("nao_encontrado");
    expect(fields.httpStatus).toBe(404);
  });

  it("429 registra outcome limite_excedido e continua lançando CnpjLookupUpstreamError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => brasilApiResponse(429, { message: "too many requests" })),
    );

    await expect(fetchCnpjFromBrasilApi(CNPJ_VALIDO)).rejects.toThrow(CnpjLookupUpstreamError);

    const fields = logSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(fields.outcome).toBe("limite_excedido");
    expect(fields.httpStatus).toBe(429);
  });

  it("falha de rede (fetch rejeita) registra outcome erro com httpStatus null", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNRESET");
      }),
    );

    await expect(fetchCnpjFromBrasilApi(CNPJ_VALIDO)).rejects.toThrow(CnpjLookupUpstreamError);

    const fields = logSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(fields.outcome).toBe("erro");
    expect(fields.httpStatus).toBeNull();
  });
});
