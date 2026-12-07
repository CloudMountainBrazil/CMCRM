import { describe, expect, it } from "vitest";
import { comRotuloDeOrigem } from "./origem.js";

const balde = (key: string, label: string) => ({ key, label, won: 1, lost: 1, winRate: 0.5 });

describe("comRotuloDeOrigem (Métricas de fechamento, HML58 D8)", () => {
  it("troca o slug cru pelo rótulo pt-BR do cadastro de origem", () => {
    const rotulos = comRotuloDeOrigem([
      balde("formulario", "formulario"),
      balde("indicacao", "indicacao"),
      balde("email", "email"),
      balde("evento", "evento"),
      balde("whatsapp", "whatsapp"),
    ]).map((b) => b.label);
    expect(rotulos).toEqual(["Formulário", "Indicação", "E-mail", "Evento", "WhatsApp"]);
  });

  it("mantém o balde 'Não informado'", () => {
    expect(comRotuloDeOrigem([balde("__sem_dado__", "Não informado")])[0]?.label).toBe(
      "Não informado",
    );
  });
});
