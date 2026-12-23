import { describe, expect, it } from "vitest";
import { findActiveLocation, resolveHeaderText } from "./AdminLayout.js";
import type { AdminSection } from "./AdminLayout.js";

/**
 * Curadoria do menu lateral (12/10/2026): os 20 `section` que as páginas de Administração já
 * (ampliado a 22 em 09/11/2026, U-CRMB-22 onda 3: campos personalizados e automações)
 * passavam ao layout (inalterados) agora caem em 9 GRUPOS; cada grupo com mais de uma página
 * ganha abas. Este teste cobre só a função pura — montar o layout inteiro exigiria mock de
 * `usePageChrome`/`useShellData`/roteador para nenhum ganho de cobertura real.
 */
describe("findActiveLocation", () => {
  it.each<[AdminSection, string, number]>([
    ["saude-do-sistema", "visao-geral", 2],
    ["organizacao", "visao-geral", 2],
    ["usuarios", "usuarios-acessos", 1],
    ["comercial", "comercial-cadastros", 6],
    ["pipelines", "comercial-cadastros", 6],
    ["duplicatas", "comercial-cadastros", 6],
    ["campos-personalizados", "comercial-cadastros", 6],
    ["automacoes", "comercial-cadastros", 6],
    ["verticais", "comercial-cadastros", 6],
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

  it("todas as 23 páginas aparecem em algum grupo, sem repetição", () => {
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
      "campos-personalizados",
      "automacoes",
      "verticais",
    ];
    const groupIds = sections.map((section) => findActiveLocation(section)?.group.id);
    expect(groupIds.every(Boolean)).toBe(true);
    expect(new Set(groupIds).size).toBe(9);
  });
});

/**
 * Item 1 do R4 (12/10/2026): o cartao de cabecalho parava de repetir o `title` da pagina e
 * passava a mostrar o rotulo da aba ativa em grupo com mais de uma pagina, ou o nome do grupo
 * em grupo de pagina unica (sem aba para repetir).
 */
describe("resolveHeaderText", () => {
  it("grupo com mais de uma pagina: heading = rotulo da aba, overline = nome do grupo", () => {
    const location = findActiveLocation("subscricao");
    expect(resolveHeaderText(location, "Subscrição")).toEqual({
      heading: "Licença",
      overline: "Subscrição e Licença",
    });
  });

  it("grupo de pagina unica: heading = nome do grupo, overline volta ao padrao", () => {
    const location = findActiveLocation("ia-consumo");
    expect(resolveHeaderText(location, "Consumo de IA")).toEqual({
      heading: "Consumo de IA",
      overline: "Administração do sistema",
    });
  });

  it("section sem grupo (location undefined): heading cai no title, overline no padrao", () => {
    expect(resolveHeaderText(undefined, "Qualquer título")).toEqual({
      heading: "Qualquer título",
      overline: "Administração do sistema",
    });
  });
});
