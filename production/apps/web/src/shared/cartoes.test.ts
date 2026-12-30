import { describe, expect, it } from "vitest";
import { rotuloDoCartao } from "./cartoes.js";

const fontes = import.meta.glob<string>("../pages/**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});
const coluna = (id: string, header: unknown) => ({ id, columnDef: { header } });

describe("lista em cartões", () => {
  it("rotula as colunas secundárias, não o nome nem as ações", () => {
    expect(rotuloDoCartao(coluna("grupo", "Grupo"), "empresa")).toBe("Grupo: ");
    // a principal sai vazia: sem texto antes, e marcada para ocupar a linha do cartão
    expect(rotuloDoCartao(coluna("empresa", "Empresa"), "empresa")).toBe("");
    expect(rotuloDoCartao(coluna("acaoArquivar", "Arquivamento"), "empresa")).toBeUndefined();
    expect(rotuloDoCartao(coluna("acoes", ""), "empresa")).toBeUndefined();
    expect(
      rotuloDoCartao(
        coluna("selecao", () => null),
        "empresa",
      ),
    ).toBeUndefined();
  });

  it.each([
    "companies/CompaniesPage.tsx",
    "people/PeoplePage.tsx",
    "leads/LeadsPage.tsx",
    "proposals/ProposalsPage.tsx",
    "products/ProductsPage.tsx",
    "economic-groups/EconomicGroupsPage.tsx",
    "opportunities/OpportunitiesPage.tsx",
    "opportunities/UnassignedOpportunitiesPage.tsx",
    "tasks/ui.tsx",
    "meetings/ui.tsx",
  ])("%s usa os cartões", (arquivo) => {
    const fonte = fontes[`../pages/${arquivo}`];
    for (const classe of ["bloco", "cabecalho", "linha", "celula"])
      expect(fonte).toContain(`cartoes.${classe}`);
  });
});
