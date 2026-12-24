import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShellData } from "../../shell/useSession.js";
import type { UserDto } from "../../api/users-teams.js";

const {
  listUsersMock,
  listTeamsMock,
  listPermissionProfilesMock,
  listCapabilitiesMock,
  deactivateUserMock,
} = vi.hoisted(() => ({
  listUsersMock: vi.fn(),
  listTeamsMock: vi.fn(),
  listPermissionProfilesMock: vi.fn(),
  listCapabilitiesMock: vi.fn(),
  deactivateUserMock: vi.fn(),
}));

vi.mock("../../api/users-teams.js", () => ({
  listUsers: listUsersMock,
  listTeams: listTeamsMock,
  listPermissionProfiles: listPermissionProfilesMock,
  listCapabilities: listCapabilitiesMock,
  deactivateUser: deactivateUserMock,
  reactivateUser: vi.fn(),
  redefinirSenha: vi.fn(),
  removeUser: vi.fn(),
  setMasterEmail: vi.fn(),
  setUserRole: vi.fn(),
  updateUserAssignment: vi.fn(),
}));

vi.mock("../../shell/useSession.js", () => ({
  useShellData: (): ShellData => ({
    organization: null,
    user: {
      id: "admin-1",
      name: "Admin da Organização",
      email: "admin@empresaazul.test",
      role: "org_admin",
      phone: null,
      jobTitle: null,
      capabilities: [],
    },
    navCounts: { communications: 0, approvals: 0, leads: 0, messages: 0 },
    presalesConfigured: false,
    cmiamAdminUrl: null,
    loading: false,
    indisponivel: false,
    motivoDaIndisponibilidade: null,
  }),
}));

/** `AdminLayout` real precisa do contexto do shell só para o cabeçalho — mesmo passthrough de
 * `AdminSystemHealthPage.test.tsx`. Como ele descarta a prop `actions`, nem monta
 * `InviteUserDialog`, que não é parte do que este teste prova. */
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminUsersPage } = await import("./AdminUsersPage.js");

const USER: UserDto = {
  id: "user-1",
  name: "Vendedora Ana",
  email: "ana@empresaazul.test",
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
};

function setup() {
  listUsersMock.mockReset().mockResolvedValue([USER]);
  listTeamsMock.mockReset().mockResolvedValue([]);
  listPermissionProfilesMock.mockReset().mockResolvedValue([]);
  listCapabilitiesMock.mockReset().mockResolvedValue([]);
  deactivateUserMock.mockReset().mockResolvedValue({});
}

/**
 * Linha de usuário: "Editar acesso" visível e o resto no menu "⋯" (rótulo próprio por linha). O
 * menu abre os diálogos de fora dele, senão sumiriam quando ele fecha (CMCRM-049).
 */
describe("AdminUsersPage — ações da linha", () => {
  it("só 'Editar acesso' fica visível; o menu tem o resto e abre a confirmação", async () => {
    const user = userEvent.setup();
    setup();
    render(<AdminUsersPage />);

    expect(await screen.findByRole("button", { name: "Editar acesso" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desativar" })).toBeNull();

    await user.click(screen.getByRole("button", { name: `Ações do usuário ${USER.name}` }));
    const menu = await screen.findByRole("menu");
    for (const name of ["Promover a Administrador", "Redefinir senha", "Desativar", "Remover"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }

    await user.click(within(menu).getByRole("menuitem", { name: "Desativar" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: `Desativar ${USER.name}` })).toBeInTheDocument(),
    );
    expect(deactivateUserMock).not.toHaveBeenCalled();
  });

  it.each([
    ["Promover a Administrador", `Promover a Administrador ${USER.name}?`],
    ["Redefinir senha", `Redefinir a senha de ${USER.name}?`],
    ["Remover", `Remover ${USER.name}`],
  ])("'%s' no menu pede confirmação antes de agir", async (item, titulo) => {
    const user = userEvent.setup();
    setup();
    render(<AdminUsersPage />);

    await user.click(await screen.findByRole("button", { name: `Ações do usuário ${USER.name}` }));
    await user.click(await screen.findByRole("menuitem", { name: item }));
    expect(await screen.findByRole("dialog", { name: titulo })).toBeInTheDocument();
  });
});

/** CRM-RES-B/R3 — inativos (usuários de teste) saem da lista padrão; o filtro os devolve. */
describe("AdminUsersPage — Mostrar inativos (CRM-RES-B, R3)", () => {
  it("lista padrão só com ativos; o filtro mostra os inativos; nada é apagado", async () => {
    const user = userEvent.setup();
    setup();
    const INATIVO: UserDto = { ...USER, id: "user-2", name: "[HML68] Teste", status: "inativo" };
    listUsersMock.mockResolvedValue([USER, INATIVO]);
    render(<AdminUsersPage />);

    await screen.findByText(USER.name);
    expect(screen.queryByText(INATIVO.name)).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Mostrar inativos" }));
    expect(screen.getByText(INATIVO.name)).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Mostrar inativos" }));
    expect(screen.queryByText(INATIVO.name)).not.toBeInTheDocument();
    // a consulta continua trazendo tudo: o filtro é de exibição, nada sai do servidor nem do banco
    expect(listUsersMock).toHaveBeenCalledWith({ includeInactive: true });
  });
});
