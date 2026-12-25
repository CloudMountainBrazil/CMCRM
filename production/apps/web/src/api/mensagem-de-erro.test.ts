import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet, apiPost } from "./client.js";

afterEach(() => vi.unstubAllGlobals());

const responder = (status: number, corpo: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify(corpo), { status })),
  );

describe("erro que a pessoa entende", () => {
  it.each([
    [500, { message: "Internal server error" }, /Não foi possível salvar: o servidor falhou/],
    [500, {}, /Não foi possível salvar: o servidor falhou/],
    [403, { message: "Forbidden resource" }, /Seu perfil não permite/],
    [400, { message: "informe o nome" }, /informe o nome/],
  ])("%s ao gravar", async (status, corpo, frase) => {
    responder(status, corpo);
    await expect(apiPost("/companies", {})).rejects.toThrow(frase);
  });

  it.each([
    [503, "Não foi possível confirmar o par com o CMPCP agora; tente de novo em instantes."],
    [502, "extração de CNPJ por imagem indisponível (a chave) — digite o CNPJ manualmente"],
    [503, "Não foi possível iniciar a exportação agora. Tente de novo em instantes."],
    [
      502,
      "a explicação por IA está indisponível (a chave da instalação no CMSaaS não está configurada)",
    ],
    [503, "a trilha de auditoria ainda não pôde ser apagada — repita a eliminação para concluir"],
  ])("%s com a frase do produto: %s", async (status, frase) => {
    responder(status, { message: frase });
    await expect(apiPost("/companies", {})).rejects.toThrow(frase);
  });

  it.each([
    [500, "a chave da instalação não está configurada"],
    [502, "Bad Gateway"],
    [502, "connect ECONNREFUSED 10.0.0.7:443"],
    [503, "Erro interno do servidor"],
  ])("%s continua genérico: %s", async (status, frase) => {
    responder(status, { message: frase });
    await expect(apiPost("/companies", {})).rejects.toThrow(/o servidor falhou/);
  });

  it("tira o detalhe técnico do parêntese e mantém o que fazer", async () => {
    responder(502, {
      message: "extração indisponível (fetch failed) — digite o CNPJ manualmente",
    });
    await expect(apiPost("/companies", {})).rejects.toThrow(
      /^extração indisponível — digite o CNPJ manualmente$/,
    );
  });

  it("sem rede, ao carregar", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiGet("/companies")).rejects.toThrow(/sem conexão com o servidor/);
  });
});
