import { describe, expect, it } from "vitest";
import { avisoDeEscopoProprio } from "./escopoProprio.js";

describe("avisoDeEscopoProprio", () => {
  it("explica a lista vazia de quem só vê o que é seu, e cala para os demais", () => {
    expect(avisoDeEscopoProprio({ profileSlug: "visualizador" }, "as empresas")).toBe(
      "Seu perfil de acesso mostra só as empresas em que você é o responsável.",
    );
    expect(avisoDeEscopoProprio({ profileSlug: "gestor-comercial" }, "as empresas")).toBeNull();
    expect(avisoDeEscopoProprio(null, "as empresas")).toBeNull();
  });
});
