import { describe, expect, it } from "vitest";
import { splitQuotedHtml, splitQuotedText } from "./email-quote.js";

/**
 * doc 19 Fase 3 — o corte entre "o que a pessoa escreveu agora" e "o histórico que o cliente
 * de e-mail dela colou embaixo". Os casos são as formas REAIS que chegam: a atribuição do
 * Gmail em português, o `-----Mensagem original-----` do Outlook, o `>` do texto puro e o
 * `<blockquote>` — que é o único marcador estrutural que sobrevive a `sanitizeEmailHtml`
 * (a allowlist do servidor não permite `class`, então `gmail_quote` nunca chega ao banco).
 */
describe("splitQuotedText", () => {
  it("corta na atribuição do Gmail em português", () => {
    const { visible, quoted } = splitQuotedText(
      "Fechado, pode seguir.\n\nEm ter., 18 de ago. de 2026 às 09:12, Ana <ana@x.test> escreveu:\n> Podemos fechar?",
    );
    expect(visible).toBe("Fechado, pode seguir.");
    expect(quoted).toContain("Podemos fechar?");
  });

  it("corta no cabeçalho colado pelo Outlook", () => {
    const { visible, quoted } = splitQuotedText(
      "Segue revisado.\n\n-----Mensagem original-----\nDe: Ana\nAssunto: Proposta",
    );
    expect(visible).toBe("Segue revisado.");
    expect(quoted).toContain("De: Ana");
  });

  it("corta na primeira linha citada com '>'", () => {
    const { visible, quoted } = splitQuotedText("Concordo.\n> proposta anterior");
    expect(visible).toBe("Concordo.");
    expect(quoted).toBe("> proposta anterior");
  });

  it("não corta mensagem sem citação nenhuma", () => {
    const texto = "Bom dia, tudo certo por aqui.";
    expect(splitQuotedText(texto)).toEqual({ visible: texto, quoted: null });
  });

  it("não esconde nada quando a mensagem é SÓ citação — o cartão ficaria vazio", () => {
    const texto = "> só o histórico\n> e mais nada";
    expect(splitQuotedText(texto)).toEqual({ visible: texto, quoted: null });
  });
});

describe("splitQuotedHtml", () => {
  it("corta no <blockquote>, que é o marcador que sobrevive à sanitização", () => {
    const { visible, quoted } = splitQuotedHtml(
      "<p>Fechado, pode seguir.</p><blockquote><p>Podemos fechar?</p></blockquote>",
    );
    expect(visible).toBe("<p>Fechado, pode seguir.</p>");
    expect(quoted).toContain("Podemos fechar?");
  });

  it("corta na atribuição em texto quando o cliente não usou blockquote", () => {
    const { visible, quoted } = splitQuotedHtml(
      "<div>Combinado.</div><div>Em ter., 18 de ago. de 2026 às 09:12, Ana escreveu:</div><div>texto antigo</div>",
    );
    expect(visible).toBe("<div>Combinado.</div>");
    expect(quoted).toContain("texto antigo");
  });

  it("não corta HTML sem citação", () => {
    const html = "<p>Bom dia, tudo certo por aqui.</p>";
    expect(splitQuotedHtml(html)).toEqual({ visible: html, quoted: null });
  });

  it("não esconde nada quando o HTML inteiro é citação", () => {
    const html = "<blockquote><p>só histórico</p></blockquote>";
    expect(splitQuotedHtml(html)).toEqual({ visible: html, quoted: null });
  });
});
