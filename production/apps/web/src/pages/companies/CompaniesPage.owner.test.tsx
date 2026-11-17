import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyListItemDto } from "../../api/companies.js";
import type { ShellData } from "../../shell/useSession.js";

const { listCompaniesMock, updateCompanyMock, listUsersMock } = vi.hoisted(() => ({
  listCompaniesMock: vi.fn(),
  updateCompanyMock: vi.fn(),
  listUsersMock: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../shell/PageChromeContext.js", () => ({ usePageChrome: () => undefined }));
vi.mock("../../api/companies.js", () => ({
  listCompanies: listCompaniesMock,
  updateCompany: updateCompanyMock,
  getCompaniesSummary: () => Promise.reject(new Error("sem faixa")),
}));
vi.mock("../../api/users-teams.js", () => ({ listUsers: listUsersMock }));
vi.mock("../../api/enrichment.js", () => ({
  isIrregularRegistration: () => false,
  runEnrichment: vi.fn(),
}));
vi.mock("../../shared/CustomFieldsSection.js", () => ({
  useCustomFieldDefinitions: () => [],
  CustomFieldFilterValueInput: () => null,
}));
vi.mock("./CreateCompanyDialog.js", () => ({ CreateCompanyDialog: () => null }));
vi.mock("./ImportCompaniesDialog.js", () => ({ ImportCompaniesDialog: () => null }));
vi.mock("../../shell/useSession.js", async () => {
  const real = await vi.importActual<typeof import("../../shell/useSession.js")>(
    "../../shell/useSession.js",
  );
  return {
    ...real,
    useShellData: (): Pick<ShellData, "user"> => ({
      user: {
        id: "viewer",
        name: "Viewer",
        email: "v@x.test",
        role: "member",
        phone: null,
        jobTitle: null,
        capabilities: ["business.write"],
      },
    }),
  };
});

import { CompaniesPage, SEM_RESPONSAVEL_FILTER } from "./CompaniesPage.js";

function empresa(id: string, name: string, owner: [string, string] | null): CompanyListItemDto {
  return {
    id,
    name,
    legalName: null,
    taxId: null,
    domain: null,
    sector: "TI",
    segment: null,
    type: "cliente",
    ownerUserId: owner?.[0] ?? null,
    ownerName: owner?.[1] ?? null,
    relationshipStatus: "ativo",
    potential: null,
    lastInteractionAt: null,
    nextAction: null,
    tags: [],
    economicGroupId: null,
    economicGroupName: null,
    createdAt: "2026-11-01T00:00:00Z",
    customFields: {},
    enrichmentSources: [],
  } as unknown as CompanyListItemDto;
}

const ATUAL = [empresa("c1", "Acme", ["u1", "Ana Souza"]), empresa("c2", "Beta", null)];

// A página é pesada (tabela + Radix Select); sob a suíte inteira em paralelo o 1º teste passa de 5 s.
vi.setConfig({ testTimeout: 20_000 });

/** Radix Select em jsdom precisa destes stubs de ponteiro/rolagem. */
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

async function escolher(trigger: HTMLElement, opcao: string) {
  await userEvent.click(trigger);
  await userEvent.click(await screen.findByRole("option", { name: opcao }));
}

describe("CompaniesPage — dono da conta (ES1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listCompaniesMock.mockResolvedValue(ATUAL);
    listUsersMock.mockResolvedValue([
      { id: "u1", name: "Ana Souza", status: "ativo" },
      { id: "u2", name: "Bruno Lima", status: "ativo" },
    ]);
  });

  it('o filtro tem "Sem responsável" e ele chama `listCompanies` com `semDono: true`', async () => {
    render(<CompaniesPage />);
    await waitFor(() => expect(listCompaniesMock).toHaveBeenCalled());
    expect(listCompaniesMock.mock.calls.at(-1)![1]).toMatchObject({ semDono: false });

    await escolher(
      await screen.findByRole("combobox", { name: "Filtrar por responsável" }),
      "Sem responsável",
    );

    await waitFor(() =>
      expect(listCompaniesMock.mock.calls.at(-1)![1]).toMatchObject({ semDono: true }),
    );
    expect(SEM_RESPONSAVEL_FILTER).not.toBe("");
  });

  it("?semDono=true na URL abre a lista já filtrada, e o filtro escolhido na tela escreve/limpa o parâmetro", async () => {
    window.history.replaceState(null, "", "/app/companies?semDono=true");
    try {
      render(<CompaniesPage />);
      await waitFor(() => expect(listCompaniesMock).toHaveBeenCalled());
      // a PRIMEIRA leitura já sai com o filtro — não há uma leitura sem filtro antes
      expect(listCompaniesMock.mock.calls[0]![1]).toMatchObject({ semDono: true });
      expect(
        await screen.findByRole("combobox", { name: "Filtrar por responsável" }),
      ).toHaveTextContent("Sem responsável");
      expect(window.location.search).toBe("?semDono=true");

      await escolher(
        screen.getByRole("combobox", { name: "Filtrar por responsável" }),
        "Responsável: todos",
      );
      await waitFor(() => expect(window.location.search).toBe(""));
      await escolher(
        screen.getByRole("combobox", { name: "Filtrar por responsável" }),
        "Sem responsável",
      );
      await waitFor(() => expect(window.location.search).toBe("?semDono=true"));
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("atribuição em massa com 403 parcial mostra “N atribuídas, M recusadas” e mantém a seleção", async () => {
    const { ApiError } = await import("../../api/client.js");
    updateCompanyMock.mockImplementation((id: string) =>
      id === "c1"
        ? Promise.reject(new ApiError(403, "Seu perfil não pode trocar o responsável."))
        : Promise.resolve({}),
    );
    render(<CompaniesPage />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Selecionar linha 1" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Selecionar linha 2" }));

    await escolher(
      await screen.findByRole("combobox", {
        name: "Atribuir responsável às empresas selecionadas",
      }),
      "Bruno Lima",
    );
    await userEvent.click(screen.getByRole("button", { name: "Atribuir responsável" }));

    const aviso = await screen.findByText(/1 atribuídas, 1 recusadas/);
    expect(aviso).toHaveTextContent("Seu perfil não pode trocar o responsável.");
    expect(updateCompanyMock).toHaveBeenCalledTimes(2);
    expect(updateCompanyMock).toHaveBeenCalledWith("c1", { ownerUserId: "u2" });
    expect(updateCompanyMock).toHaveBeenCalledWith("c2", { ownerUserId: "u2" });
    // As que foram gravadas disparam recarga da lista.
    await waitFor(() => expect(listCompaniesMock.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByText(/2 empresas selecionadas/)).toBeInTheDocument();
  });

  it("atribuição em massa sem recusa limpa a seleção e não mostra aviso", async () => {
    updateCompanyMock.mockResolvedValue({});
    render(<CompaniesPage />);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Selecionar linha 2" }));
    await escolher(
      await screen.findByRole("combobox", {
        name: "Atribuir responsável às empresas selecionadas",
      }),
      "Ana Souza",
    );
    await userEvent.click(screen.getByRole("button", { name: "Atribuir responsável" }));
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/recusadas/)).not.toBeInTheDocument();
    expect(within(document.body).queryByText(/empresa selecionada/)).not.toBeInTheDocument();
  });
});
