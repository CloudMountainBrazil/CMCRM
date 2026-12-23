import { describe, expect, it } from "vitest";
import { ALL_NAV_ITEMS } from "./nav.js";

/** K-CRM-D, D-11/D-12: itens vizinhos que parecem duplicados por usarem o mesmo ícone. */
describe("menu lateral — ícones distintos", () => {
  const icone = (rotulo: string) => ALL_NAV_ITEMS.find((item) => item.label === rotulo)?.icon;

  it("E-mail e Mensagens têm ícones diferentes", () => {
    expect(icone("E-mail")).toBeDefined();
    expect(icone("E-mail")).not.toBe(icone("Mensagens"));
  });

  it("'Sem responsável' não repete o ícone de Oportunidades", () => {
    expect(icone("Sem responsável")).toBeDefined();
    expect(icone("Sem responsável")).not.toBe(icone("Oportunidades"));
  });
});
