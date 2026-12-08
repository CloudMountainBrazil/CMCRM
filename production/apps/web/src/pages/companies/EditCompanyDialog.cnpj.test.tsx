import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyDetailDto } from "../../api/companies.js";

const { updateCompanyMock } = vi.hoisted(() => ({ updateCompanyMock: vi.fn() }));

vi.mock("../../api/companies.js", () => ({ updateCompany: updateCompanyMock }));
vi.mock("../../api/economic-groups.js", () => ({ listEconomicGroups: () => Promise.resolve([]) }));
vi.mock("../../api/users-teams.js", () => ({ listUsers: () => Promise.resolve([]) }));
vi.mock("../../shell/useSession.js", async () => {
  const real = await vi.importActual<typeof import("../../shell/useSession.js")>(
    "../../shell/useSession.js",
  );
  return { ...real, useShellData: () => ({ user: null }) };
});

import { EditCompanyDialog } from "./EditCompanyDialog.js";

function empresa(over: Partial<CompanyDetailDto> = {}): CompanyDetailDto {
  return {
    id: "c1",
    name: "Petrobras antiga",
    ownerUserId: null,
    ownerName: null,
    sector: "Energia",
    segment: null,
    type: "cliente",
    taxId: "33.000.167/0001-01",
    domain: null,
    origin: null,
    relationshipStatus: "ativo",
    nextAction: null,
    economicGroupId: null,
    isStrategic: false,
    ...over,
  } as CompanyDetailDto;
}

async function abrirESalvar(
  company: CompanyDetailDto,
  editar?: (campo: HTMLElement) => Promise<void>,
) {
  render(<EditCompanyDialog company={company} onUpdated={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Editar" }));
  const campo = await screen.findByLabelText("CNPJ (opcional)");
  if (editar) await editar(campo);
  await userEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
  await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
  return updateCompanyMock.mock.calls[0]![1] as Record<string, unknown>;
}

describe("EditCompanyDialog — apagar o CNPJ (CRM-CNPJ)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateCompanyMock.mockResolvedValue(empresa({ taxId: null }));
  });

  it("CNPJ esvaziado vai ao servidor como `taxId: null` (antes saía do corpo e nada era apagado)", async () => {
    const payload = await abrirESalvar(empresa(), (campo) => userEvent.clear(campo));
    expect(payload).toHaveProperty("taxId", null);
  });

  it("CNPJ só com espaços também apaga", async () => {
    const payload = await abrirESalvar(empresa(), async (campo) => {
      await userEvent.clear(campo);
      await userEvent.type(campo, "   ");
    });
    expect(payload).toHaveProperty("taxId", null);
  });

  it("CNPJ mantido segue igual", async () => {
    const payload = await abrirESalvar(empresa());
    expect(payload).toHaveProperty("taxId", "33.000.167/0001-01");
  });
});
