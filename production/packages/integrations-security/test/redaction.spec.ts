import { describe, expect, it } from "vitest";
import {
  redactData,
  redactErrorEvent,
  redactingSpanExporter,
  redactText,
  redactUrl,
} from "../src/redaction.js";

const limpo = (texto: string) => expect(texto).not.toMatch(/SEG-/);

describe("regra única de máscara", () => {
  it("cabeçalhos, chaves e códigos em texto livre", () => {
    for (const t of [
      "x-pair-key: SEG-1",
      "x-api-key=SEG-1",
      "x-cmcrm-worker-secret: SEG-1",
      "authorization: Basic U0VHLTEyMzQ1Njc4",
      "Authorization: Bearer SEG-1",
      "set-cookie: a=SEG-1; b=SEG-2; HttpOnly",
      '{"password":"SEG-1 SEG-2","recoveryCode":"SEG-3","inviteCode": "SEG-4"}',
      "GET https://a.exemplo/cb?code=SEG-1&state=SEG-2 falhou",
      "redis://:SEG-1@host:6379/0",
      "senha=123456SEG-1",
    ]) {
      expect(redactText(t)).not.toMatch(/SEG-|U0VHLTEyMzQ1Njc4/);
    }
  });

  it("não mexe no que não é credencial", () => {
    for (const t of [
      "erro em conexão ociosa (code=57P01)",
      "input_tokens: 500",
      "Mapped {/integrations/webhooks/read-ai/:token, POST} route",
      "webhook do Read.ai com token não reconhecido",
      "/companies/:id",
    ]) {
      expect(redactText(t)).toBe(t);
    }
  });

  it("entrada montada para travar termina depressa", () => {
    const inicio = performance.now();
    for (const t of [
      "a-".repeat(32000),
      "/".repeat(64000),
      "a.".repeat(32000),
      "eyJ-".repeat(16000),
    ]) {
      redactText(t);
    }
    expect(performance.now() - inicio).toBeLessThan(1000);
  });

  it("URL: query inteira e token no caminho", () => {
    expect(redactUrl("/auth/cmiam/retorno?code=a&state=b")).toBe("/auth/cmiam/retorno?[REDACTED]");
    expect(redactUrl("/api/integrations/webhooks/read-ai/SEG-9")).toBe(
      "/api/integrations/webhooks/read-ai/[REDACTED]",
    );
  });

  it("code/state da requisição e Authorization de outro esquema", () => {
    limpo(JSON.stringify(redactData({ query: { code: "SEG-1", state: "SEG-2" } })));
    expect(redactData({ code: "57P01" })).toEqual({ code: "57P01" });
    limpo(redactText("Authorization: Digest username=SEG-1, response=SEG-2"));
  });

  it("objeto e Error, sem alterar o original", () => {
    const erro = new Error("falhou com Bearer SEG-1");
    const entrada = { err: erro, headers: { "x-pair-key": "SEG-2" }, input_tokens: 3 };
    const saida = redactData(entrada);
    limpo(saida.err.message + saida.err.stack + JSON.stringify(saida));
    expect(saida.err).toBeInstanceOf(Error);
    expect(saida.input_tokens).toBe(3);
    expect(erro.message).toContain("SEG-1");
  });

  it("span do OTel sai mascarado", () => {
    let exportado = "";
    const exportador = redactingSpanExporter({
      export(spans: never[], _cb: never) {
        exportado = JSON.stringify(spans);
      },
    });
    exportador.export(
      [
        {
          attributes: {
            "url.full": "https://a.exemplo/x?key=SEG-1",
            "url.query": "code=SEG-2",
            "http.target": "/cb?state=SEG-3",
          },
          events: [{ attributes: { "exception.message": "Bearer SEG-4" } }],
          status: { message: "x-pair-key: SEG-5" },
        },
      ] as never[],
      undefined as never,
    );
    expect(exportado).toContain("url.full");
    limpo(exportado);
  });

  it("evento do painel de erros perde cabeçalho, cookie, corpo e query", () => {
    const evento = redactErrorEvent({
      message: "Bearer SEG-1",
      request: {
        method: "POST",
        url: "https://api/x?code=SEG-2",
        headers: { "x-pair-key": "SEG-3" },
        data: "SEG-4",
      },
    });
    limpo(JSON.stringify(evento));
    expect(evento.request).toEqual({ method: "POST", url: "https://api/x?[REDACTED]" });
  });
});
