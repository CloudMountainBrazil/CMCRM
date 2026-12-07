import { describe, expect, it } from "vitest";
import { perfilDoUsuarioLabel } from "./perfil.js";

/** K-CRM-D, D-5: o rodapé e o selo da administração mostram o PERFIL, nunca "Membro". */
describe("perfilDoUsuarioLabel", () => {
  it("administrador", () => {
    expect(perfilDoUsuarioLabel({ role: "org_admin", profileSlug: null })).toBe("Administrador");
  });

  it.each([
    ["gestor-comercial", "Gestor Comercial"],
    ["diretor-comercial", "Diretor Comercial"],
    ["executivo-comercial", "Executivo Comercial"],
    ["pre-vendas", "Pré-vendas"],
    ["visualizador", "Visualizador"],
  ])("perfil de sistema %s", (slug, rotulo) => {
    expect(perfilDoUsuarioLabel({ role: "member", profileSlug: slug })).toBe(rotulo);
  });

  it("perfil criado pela organização vira texto legível, não o slug", () => {
    expect(perfilDoUsuarioLabel({ role: "member", profileSlug: "analista-de-contas" })).toBe(
      "Analista de contas",
    );
  });

  it("sem perfil: 'Sem perfil', nunca 'Membro'", () => {
    expect(perfilDoUsuarioLabel({ role: "member", profileSlug: null })).toBe("Sem perfil");
    expect(perfilDoUsuarioLabel({ role: "member" })).toBe("Sem perfil");
  });
});
