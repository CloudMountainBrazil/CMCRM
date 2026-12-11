import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShellData } from "../../shell/useSession.js";
import type { UserDto } from "../../api/users-teams.js";

const { listUsersMock } = vi.hoisted(() => ({ listUsersMock: vi.fn() }));

vi.mock("../../api/users-teams.js", () => ({
  listUsers: listUsersMock,
  listTeams: vi.fn().mockResolvedValue([]),
  listPermissionProfiles: vi.fn().mockResolvedValue([]),
  listCapabilities: vi.fn().mockResolvedValue([]),
  deactivateUser: vi.fn(),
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
      name: "Admin",
      email: "admin@empresaazul.test",
      role: "org_admin",
      phone: null,
      jobTitle: null,
      capabilities: [],
    },
    navCounts: { communications: 0, approvals: 0, leads: 0, messages: 0 },
    presalesConfigured: false,
    cmiamAdminUrl: "https://cmiam.example.test/admin",
    loading: false,
    indisponivel: false,
    motivoDaIndisponibilidade: null,
  }),
}));

vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { AdminUsersPage } = await import("./AdminUsersPage.js");

const BASE: UserDto = {
  id: "u",
  name: "Nome",
  email: "n@empresaazul.test",
  role: "member",
  status: "inativo",
  teamId: null,
  teamName: null,
  deactivatedAt: "2026-12-01T00:00:00Z",
  deactivationReason: null,
  removedAt: null,
  permissionProfileId: null,
  permissionProfileSlug: null,
  permissionProfileName: null,
  permissionProfileCapabilities: null,
  isMasterEmail: false,
};

/** CRM-L14 (20b): no modo gerido, "Reativar" só para a conta local; a vinculada aponta o CMIaM. */
describe("AdminUsersPage — reativar no modo gerido (CRM-L14, 20b)", () => {
  it("conta local inativa tem Reativar; conta vinculada mostra 'Reative no CMIaM'", async () => {
    listUsersMock.mockReset().mockResolvedValue([
      {
        ...BASE,
        id: "local",
        name: "Conta Local",
        email: "local@empresaazul.test",
        linkedToCmiam: false,
      },
      {
        ...BASE,
        id: "vinc",
        name: "Conta Vinculada",
        email: "vinc@empresaazul.test",
        linkedToCmiam: true,
      },
    ]);
    render(<AdminUsersPage />);
    await userEvent.click(await screen.findByLabelText("Mostrar inativos"));

    expect(await screen.findAllByRole("button", { name: "Reativar" })).toHaveLength(1);
    expect(screen.getAllByText("Reative no CMIaM").length).toBeGreaterThan(0);
  });
});
