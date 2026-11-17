import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyDetailDto } from "../../api/companies.js";
import type { ShellData } from "../../shell/useSession.js";
import type { UserDto } from "../../api/users-teams.js";

const { updateCompanyMock, listUsersMock, shellUserRef } = vi.hoisted(() => ({
  updateCompanyMock: vi.fn(),
  listUsersMock: vi.fn(),
  shellUserRef: { current: null as ShellData["user"] },
}));

vi.mock("../../api/companies.js", () => ({ updateCompany: updateCompanyMock }));
vi.mock("../../api/economic-groups.js", () => ({ listEconomicGroups: () => Promise.resolve([]) }));
vi.mock("../../api/users-teams.js", () => ({ listUsers: listUsersMock }));
vi.mock("../../shell/useSession.js", async () => {
  const real = await vi.importActual<typeof import("../../shell/useSession.js")>(
    "../../shell/useSession.js",
  );
  return {
    ...real,
    useShellData: (): Pick<ShellData, "user"> => ({ user: shellUserRef.current }),
  };
});

import { EditCompanyDialog } from "./EditCompanyDialog.js";

function usuario(over: Partial<UserDto>): UserDto {
  return {
    id: "u1",
    name: "Ana Souza",
    email: "ana@x.test",
    role: "member",
    status: "ativo",
    teamId: null,
    teamName: null,
    deactivatedAt: null,
    deactivationReason: null,
    removedAt: null,
    permissionProfileId: null,
    permissionProfileSlug: null,
    permissionProfileName: null,
    permissionProfileCapabilities: null,
    isMasterEmail: false,
    ...over,
  };
}

function empresa(over: Partial<CompanyDetailDto> = {}): CompanyDetailDto {
  return {
    id: "c1",
    name: "Acme",
    ownerUserId: "u1",
    ownerName: "Ana Souza",
    sector: "TI",
    segment: null,
    type: "cliente",
    taxId: null,
    domain: null,
    origin: null,
    relationshipStatus: "ativo",
    nextAction: null,
    economicGroupId: null,
    isStrategic: false,
    ...over,
  } as CompanyDetailDto;
}

function comoUsuario(capabilities: string[]) {
  shellUserRef.current = {
    id: "viewer",
    name: "Viewer",
    email: "v@x.test",
    role: "member",
    phone: null,
    jobTitle: null,
    capabilities,
  };
}

async function abrir(company: CompanyDetailDto) {
  render(<EditCompanyDialog company={company} onUpdated={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Editar" }));
  const dono = await screen.findByRole("combobox", { name: "Dono (responsável)" });
  await waitFor(() => expect(listUsersMock).toHaveBeenCalled());
  return dono;
}

async function salvar() {
  await userEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
}

describe("EditCompanyDialog — campo Dono (ES1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    comoUsuario(["business.write", "companies.owner.reassign"]);
    listUsersMock.mockResolvedValue([
      usuario({ id: "u1", name: "Ana Souza" }),
      usuario({ id: "u2", name: "Bruno Lima" }),
    ]);
    updateCompanyMock.mockResolvedValue(empresa());
  });

  it("o Select começa no dono atual", async () => {
    const dono = await abrir(empresa());
    await waitFor(() => expect(dono).toHaveValue("u1"));
  });

  it("não envia `ownerUserId` quando o dono não mudou", async () => {
    await abrir(empresa());
    await salvar();
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(updateCompanyMock.mock.calls[0]![1]).not.toHaveProperty("ownerUserId");
  });

  it('"Sem responsável" envia `ownerUserId: null`', async () => {
    const dono = await abrir(empresa());
    await userEvent.selectOptions(dono, "Sem responsável");
    await salvar();
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(updateCompanyMock.mock.calls[0]![1]).toHaveProperty("ownerUserId", null);
  });

  it("trocar para outro usuário envia o id novo", async () => {
    const dono = await abrir(empresa());
    await userEvent.selectOptions(dono, "Bruno Lima");
    await salvar();
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(updateCompanyMock.mock.calls[0]![1]).toHaveProperty("ownerUserId", "u2");
  });

  it("sem `companies.owner.reassign`, conta que já tem dono: desabilitado e com o motivo", async () => {
    comoUsuario(["business.write"]);
    const dono = await abrir(empresa());
    expect(dono).toBeDisabled();
    expect(dono).toHaveAccessibleDescription(/já tem responsável/i);
    expect(screen.getAllByText(/já tem responsável/i).length).toBeGreaterThan(0);
  });

  it("sem `reassign`, conta SEM dono: pode atribuir", async () => {
    comoUsuario(["business.write"]);
    const dono = await abrir(empresa({ ownerUserId: null, ownerName: null }));
    expect(dono).toBeEnabled();
    await userEvent.selectOptions(dono, "Bruno Lima");
    await salvar();
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(updateCompanyMock.mock.calls[0]![1]).toHaveProperty("ownerUserId", "u2");
  });

  it("dono inativo aparece como opção desabilitada “Fulano (inativo)” e editar outro campo não o reenvia", async () => {
    const dono = await abrir(empresa({ ownerUserId: "u9", ownerName: "Fulano" }));
    await waitFor(() => expect(dono).toHaveValue("u9"));
    expect(screen.getByRole("option", { name: "Fulano (inativo)" })).toBeDisabled();
    await salvar();
    await waitFor(() => expect(updateCompanyMock).toHaveBeenCalledTimes(1));
    expect(updateCompanyMock.mock.calls[0]![1]).not.toHaveProperty("ownerUserId");
  });

  it("org_admin troca o dono mesmo sem a chave na lista", async () => {
    shellUserRef.current = { ...shellUserRef.current!, role: "org_admin", capabilities: [] };
    const dono = await abrir(empresa());
    expect(dono).toBeEnabled();
  });
});
