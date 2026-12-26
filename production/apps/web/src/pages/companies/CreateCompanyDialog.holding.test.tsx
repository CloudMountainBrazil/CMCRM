import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const holding = { cnpjMatriz: "11222333000181", legalName: "Mãe SA", partnerName: "Mãe SA" };

vi.mock("../../api/companies.js", () => ({
  createCompany: vi.fn(),
  createCompanyWithHoldingGroup: vi.fn().mockResolvedValue({ company: { id: "c1" }, group: null }),
  analyzeCnpj: vi.fn().mockResolvedValue({
    verdict: "grupo-por-holding",
    holding: { cnpjMatriz: "11222333000181", legalName: "Mãe SA", partnerName: "Mãe SA" },
    sameRootCompanies: [],
    explanation: "Sócio pessoa jurídica no quadro.",
    personSuggestions: [],
    foreignPartners: [],
  }),
}));
vi.mock("../../api/users-teams.js", () => ({ listUsers: vi.fn().mockResolvedValue([]) }));
vi.mock("../../shared/CnpjEnrichmentField.js", () => ({
  CnpjEnrichmentField: ({ onEnriched }: { onEnriched: (e: object) => void }) => (
    <button type="button" onClick={() => onEnriched({ cnpj: "1", legalName: "Filha" })}>
      consultar
    </button>
  ),
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({ CustomFieldsCreateFields: () => null }));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: null }),
  temCapacidade: () => true,
}));

import { CreateCompanyDialog } from "./CreateCompanyDialog.js";

describe("CreateCompanyDialog: cadastro sem grupo", () => {
  it("avisa em uma frase, sem citar a holding, e só então entrega a empresa", async () => {
    const onCreated = vi.fn();
    render(<CreateCompanyDialog onCreated={onCreated} />);
    await userEvent.click(screen.getByRole("button", { name: "+ Empresa" }));
    await userEvent.click(await screen.findByRole("button", { name: "consultar" }));
    await screen.findByText(/Sócio pessoa jurídica no quadro/);
    await userEvent.click(screen.getByRole("button", { name: "Criar empresa" }));
    const aviso = await screen.findByRole("status");
    expect(aviso).toHaveTextContent("Empresa cadastrada sem grupo econômico.");
    expect(aviso).not.toHaveTextContent(holding.legalName);
    expect(onCreated).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Abrir empresa" }));
    expect(onCreated).toHaveBeenCalledWith({ id: "c1" });
  });
});
