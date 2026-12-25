import { describe, expect, it } from "vitest";
import { motivoDaFalha } from "../../src/modules/presales/presales.service.js";

describe("por que o arquivo não vai ao CMPCP", () => {
  it("cita a IA quando a falha é dela", () => {
    expect(motivoDaFalha("A IA está indisponível para esta tarefa")).toBe(
      "a IA não conseguiu ler este arquivo, por isso ele não vai junto; abra Documentos e tente de novo",
    );
  });

  it.each(["falha no scan", "Invalid PDF structure.", null])("não cita a IA: %s", (erro) => {
    expect(motivoDaFalha(erro)).toBe(
      "não foi possível ler este arquivo, por isso ele não vai junto; abra Documentos e tente de novo",
    );
  });
});
