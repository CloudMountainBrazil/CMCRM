import { describe, expect, it } from "vitest";
import {
  redactFreeText,
  redactStructuredFields,
} from "../../src/modules/report-problem/redact-secrets.js";

/**
 * B4a-testes, PEÇA 1 — as quatro expressões de texto livre (`redactFreeText`) e as duas
 * camadas combinadas (`redactStructuredFields`). Chave sempre FICTÍCIA, nunca real.
 */
describe("redactFreeText — texto livre (descrição digitada pelo usuário)", () => {
  it("Bearer token", () => {
    // Fora do header `Authorization:` (que também casa com a camada chave=valor abaixo e some
    // duas vezes) — aqui isolado, para provar só a expressão do Bearer.
    const entrada = "resposta trazia junto um cabeçalho com Bearer abc123.DEF-456_ghi= dentro";
    expect(redactFreeText(entrada)).toBe(
      "resposta trazia junto um cabeçalho com Bearer [REDACTED] dentro",
    );
  });

  it("Bearer dentro de `Authorization:` também some — as duas camadas se sobrepõem e nenhuma vaza o token (achado: a saída fica com dois marcadores, não é bonita, mas não vaza)", () => {
    const entrada = "chamei a API com Authorization: Bearer abc123.DEF-456_ghi= e deu 401";
    const resultado = redactFreeText(entrada);
    expect(resultado).not.toContain("abc123");
    expect(resultado).not.toContain("DEF-456");
    expect(resultado).toBe("chamei a API com Authorization=[REDACTED] [REDACTED] e deu 401");
  });

  it("JWT (três segmentos, dois deles começando por eyJ)", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMiLCJvcmciOiJhY21lIn0.dGhpcy1uYW8tZS12YWxpZG8";
    expect(redactFreeText(`token expirado: ${jwt}`)).toBe("token expirado: [REDACTED_JWT]");
  });

  it("string de conexão postgres", () => {
    expect(redactFreeText("falha ao conectar em postgres://user:senha@host:5432/db")).toBe(
      "falha ao conectar em postgres://[REDACTED]",
    );
  });

  it.each(["mysql", "mongodb", "redis"])(
    "string de conexão %s também cai (não só postgres)",
    (esquema) => {
      const resultado = redactFreeText(`string usada: ${esquema}://user:senha@host/db`);
      expect(resultado).toBe(`string usada: ${esquema}://[REDACTED]`);
      expect(resultado).not.toContain("senha");
    },
  );

  it("chave=valor e chave: valor", () => {
    // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- fixture de teste, nunca uma senha real
    expect(redactFreeText("password=minhaSenha123 continuou dando erro")).toBe(
      "password=[REDACTED] continuou dando erro",
    );
    expect(redactFreeText("api_key: sk-abc123xyz não funcionou mais")).toBe(
      "api_key=[REDACTED] não funcionou mais",
    );
  });
});

describe("redactStructuredFields — objeto do `context` (navegador, URL, última resposta de erro)", () => {
  it("campo aninhado com nome sensível tem o valor INTEIRO mascarado, mesmo sendo objeto", () => {
    const entrada = {
      pageUrl: "/app/deals/123",
      lastResponse: {
        status: 500,
        headers: { authorization: "Bearer abc.def.ghi", "content-type": "application/json" },
      },
    };
    const saida = redactStructuredFields(entrada) as typeof entrada;
    expect(saida.lastResponse.headers.authorization).toBe("[REDACTED]");
    // O irmão de nome inócuo, ao lado do sensível, não é tocado por engano.
    expect(saida.lastResponse.headers["content-type"]).toBe("application/json");
  });

  it("defesa em profundidade: campo de nome INOCENTE (lastErrorMessage) que contém string de conexão também é limpo", () => {
    const entrada = {
      lastErrorMessage: "ECONNREFUSED ao abrir postgres://app:s3nh4@cmsrm-dev-01:5432/cmsrm",
    };
    const saida = redactStructuredFields(entrada) as typeof entrada;
    expect(saida.lastErrorMessage).toBe("ECONNREFUSED ao abrir postgres://[REDACTED]");
    expect(saida.lastErrorMessage).not.toContain("s3nh4");
  });
});
