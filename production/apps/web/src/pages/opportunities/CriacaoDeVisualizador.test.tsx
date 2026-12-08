import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { definirUsuarioDaSessao } from "../../shared/permissao.js";
import { CreateOpportunityDialog } from "./CreateOpportunityDialog.js";
import { CreateCompanyDialog } from "../companies/CreateCompanyDialog.js";
import { ImportCompaniesDialog } from "../companies/ImportCompaniesDialog.js";
import { CreatePersonDialog } from "../people/CreatePersonDialog.js";
import { CreateLeadDialog } from "../leads/CreateLeadDialog.js";
import { CreateProductDialog } from "../products/CreateProductDialog.js";
import { CreateEconomicGroupDialog } from "../economic-groups/CreateEconomicGroupDialog.js";

/**
 * CRM-FINAL1 D2 (HML63): o Visualizador via "+ Oportunidade", "+ Empresa" e afins nas LISTAS (nas
 * fichas já sumiam). A decisão mora nos diálogos de criação, que as listas montam: nenhum deles
 * desenha o gatilho sem `business.write`. Um teste por diálogo, o par Visualizador × Executivo.
 */
const VISUALIZADOR = { role: "member", capabilities: ["reports.view"] } as {
  role: "member";
  capabilities: string[];
};
const EXECUTIVO = { role: "member", capabilities: ["business.write"] } as {
  role: "member";
  capabilities: string[];
};
const nada = () => undefined;

const DIALOGOS: Array<[string, () => React.ReactElement, RegExp]> = [
  ["+ Oportunidade", () => <CreateOpportunityDialog onCreated={nada} />, /\+ Oportunidade/],
  ["+ Empresa", () => <CreateCompanyDialog onCreated={nada} />, /\+ Empresa/],
  ["Importar", () => <ImportCompaniesDialog onImported={nada} />, /Importar/],
  ["+ Pessoa", () => <CreatePersonDialog onCreated={nada} />, /\+ /],
  ["+ Lead", () => <CreateLeadDialog onCreated={nada} />, /\+ Lead/],
  ["+ Produto", () => <CreateProductDialog onCreated={nada} />, /\+ /],
  ["+ Grupo", () => <CreateEconomicGroupDialog onCreated={nada} />, /\+ /],
];

describe("listas — o Visualizador não vê gatilho de criação (CRM-FINAL1 D2)", () => {
  afterEach(() => definirUsuarioDaSessao(null));

  it.each(DIALOGOS)(
    "%s: some para o Visualizador e aparece para quem escreve",
    (_n, montar, nome) => {
      definirUsuarioDaSessao(VISUALIZADOR);
      const { unmount } = render(montar());
      expect(screen.queryByRole("button", { name: nome })).toBeNull();
      unmount();

      definirUsuarioDaSessao(EXECUTIVO);
      render(montar());
      expect(screen.getByRole("button", { name: nome })).toBeTruthy();
    },
  );
});
