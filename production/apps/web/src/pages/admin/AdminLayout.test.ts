import { describe, expect, it } from "vitest";
import { findActiveLocation } from "./AdminLayout.js";
import type { AdminSection } from "./AdminLayout.js";

/**
 * Curadoria do menu lateral (12/10/2026): os 20 `section` que as páginas de Administração já
 * passavam ao layout (inalterados) agora caem em 9 GRUPOS; cada grupo com mais de uma página
 * ganha abas. Este teste cobre só a função pura — montar o layout inteiro exigiria mock de
 * `usePageChrome`/`useShellData`/roteador para nenhum ganho de cobertura real.
 */
describe("findActiveLocation", () => {
  it.each<[AdminSection, string, number]>([
    ["saude-do-sistema", "visao-geral", 2],
    ["organizacao", "visao-geral", 2],
    ["usuarios", "usuarios-acessos", 1],
    ["comercial", "comercial-cadastros", 3],
    ["pipelines", "comercial-cadastros", 3],
    ["duplicatas", "comercial-cadastros", 3],
    ["ia-skills", "agentes-ia", 3],
    ["ia-conhecimento", "agentes-ia", 3],
    ["ia-autonomia", "agentes-ia", 3],
    ["ia-consumo", "consumo-ia", 1],
    ["subscricao", "subscricao-licenca", 2],
    ["atualizacoes", "subscricao-licenca", 2],
    ["integracoes", "integracoes-apis", 2],
    ["readai-fila", "integracoes-apis", 2],
    ["auditoria-geral", "auditoria-diagnostico", 4],
    ["auditoria", "auditoria-diagnostico", 4],
    ["ia-execucoes", "auditoria-diagnostico", 4],
    ["ia-acoes", "auditoria-diagnostico", 4],
    ["retencao", "privacidade-retencao", 2],
    ["privacidade", "privacidade-retencao", 2],
  ])("section %s cai no grupo %s (%i página(s))", (section, groupId, pageCount) => {
    const location = findActiveLocation(section);
    expect(location?.group.id).toBe(groupId);
    expect(location?.group.pages).toHaveLength(pageCount);
    expect(location?.page.section).toBe(section);
  });

  it("grupo de página única não tem abas para desenhar (pages.length === 1)", () => {
    const singlePageGroups = ["usuarios-acessos", "consumo-ia"];
    for (const groupId of singlePageGroups) {
      const location = findActiveLocation(
        groupId === "usuarios-acessos" ? "usuarios" : "ia-consumo",
      );
      expect(location?.group.pages).toHaveLength(1);
    }
  });

  it("todas as 20 páginas aparecem em algum grupo, sem repetição", () => {
    const sections: AdminSection[] = [
      "organizacao",
      "saude-do-sistema",
      "subscricao",
      "atualizacoes",
      "usuarios",
      "integracoes",
      "readai-fila",
      "comercial",
      "pipelines",
      "ia-skills",
      "ia-conhecimento",
      "ia-autonomia",
      "ia-consumo",
      "ia-execucoes",
      "ia-acoes",
      "privacidade",
      "retencao",
      "auditoria",
      "auditoria-geral",
      "duplicatas",
    ];
    const groupIds = sections.map((section) => findActiveLocation(section)?.group.id);
    expect(groupIds.every(Boolean)).toBe(true);
    expect(new Set(groupIds).size).toBe(9);
  });
});
