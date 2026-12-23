import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { createCompanyMock, listUsersMock } = vi.hoisted(() => ({
  createCompanyMock: vi.fn(),
  listUsersMock: vi.fn(),
}));

vi.mock("../../api/companies.js", () => ({
  createCompany: createCompanyMock,
  createCompanyWithHoldingGroup: vi.fn(),
  analyzeCnpj: vi.fn(),
}));
vi.mock("../../api/users-teams.js", () => ({ listUsers: listUsersMock }));
vi.mock("../../shared/CnpjEnrichmentField.js", () => ({ CnpjEnrichmentField: () => null }));
vi.mock("../../shared/CustomFieldsSection.js", () => ({ CustomFieldsCreateFields: () => null }));
vi.mock("../../shared/licenca.js", () => ({
  useEscritaBloqueada: () => ({ desabilitado: false, dica: undefined }),
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: null }),
  temCapacidade: () => true,
}));

import { CreateCompanyDialog } from "./CreateCompanyDialog.js";

async function abrir() {
  render(<CreateCompanyDialog onCreated={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "+ Empresa" }));
  await userEvent.type(await screen.findByLabelText("Nome"), "Acme");
  return screen.getByRole("combobox", { name: "Responsável (opcional)" });
}

describe("CreateCompanyDialog — campo Dono (ES1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listUsersMock.mockResolvedValue([{ id: "u2", name: "Bruno Lima", status: "ativo" }]);
    createCompanyMock.mockResolvedValue({ id: "c1" });
  });

  it('nasce em "Sem responsável" e não envia `ownerUserId`', async () => {
    const dono = await abrir();
    expect(dono).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Criar empresa" }));
    await waitFor(() => expect(createCompanyMock).toHaveBeenCalledTimes(1));
    expect(createCompanyMock.mock.calls[0]![0].ownerUserId).toBeUndefined();
  });

  it("escolher um usuário envia o id", async () => {
    const dono = await abrir();
    await waitFor(() => expect(listUsersMock).toHaveBeenCalled());
    await userEvent.selectOptions(dono, "Bruno Lima");
    await userEvent.click(screen.getByRole("button", { name: "Criar empresa" }));
    await waitFor(() => expect(createCompanyMock).toHaveBeenCalledTimes(1));
    expect(createCompanyMock.mock.calls[0]![0].ownerUserId).toBe("u2");
  });
});
