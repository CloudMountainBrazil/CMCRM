import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShellData } from "../../shell/useSession.js";
import type { PermissionProfileDto, TeamDto, UserDto } from "../../api/users-teams.js";

const { updateUserAssignmentMock } = vi.hoisted(() => ({
  updateUserAssignmentMock: vi.fn(),
}));

vi.mock("../../api/users-teams.js", () => ({
  updateUserAssignment: updateUserAssignmentMock,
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

const { EditUserAccessDialog } = await import("./EditUserAccessDialog.js");

const PROFILES: PermissionProfileDto[] = [
  {
    id: "profile-vendedor",
    slug: "vendedor",
    name: "Vendedor",
    jobRole: null,
    capabilities: ["business.write"],
    isSystem: true,
    userCount: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "profile-gestor",
    slug: "gestor-comercial",
    name: "Gestor Comercial",
    jobRole: null,
    capabilities: ["business.write", "approvals.decide"],
    isSystem: true,
    userCount: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const TEAMS: TeamDto[] = [
  {
    id: "team-norte",
    name: "Equipe Norte",
    description: null,
    managerUserId: null,
    managerName: null,
    memberCount: 1,
    isActive: true,
  },
];

const USER: UserDto = {
  id: "user-1",
  name: "Vendedora Ana",
  email: "ana@empresaazul.test",
  role: "member",
  status: "ativo",
  teamId: "team-norte",
  teamName: "Equipe Norte",
  deactivatedAt: null,
  deactivationReason: null,
  removedAt: null,
  permissionProfileId: "profile-vendedor",
  permissionProfileSlug: "vendedor",
  permissionProfileName: "Vendedor",
  permissionProfileCapabilities: ["business.write"],
  isMasterEmail: false,
};

/**
 * U-CRMB-23 (QA F2, 08/11/2026, CMCRM-043): até esta correção não existia NENHUM ponto de
 * entrada na UI para `PATCH /users/:id/assignment` (que já existia no backend e no cliente
 * web, `users-teams.ts:83`) — nenhuma ação de linha abria esse caminho. Este teste prova a
 * causa corrigida: a ação "Editar acesso" existe, abre o diálogo com os valores ATUAIS da
 * pessoa pré-selecionados, e confirmar chama o endpoint real com o payload esperado.
 */
describe("EditUserAccessDialog (U-CRMB-23/CMCRM-043)", () => {
  it("abre com o perfil e a equipe atuais, e salvar chama updateUserAssignment com o payload real", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    updateUserAssignmentMock.mockReset().mockResolvedValue({});

    render(<EditUserAccessDialog user={USER} teams={TEAMS} profiles={PROFILES} onDone={onDone} />);

    await user.click(screen.getByRole("button", { name: "Editar acesso" }));
    await screen.findByRole("dialog", { name: `Editar acesso de ${USER.name}` });

    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => {
      expect(updateUserAssignmentMock).toHaveBeenCalledWith(USER.id, {
        permissionProfileId: "profile-vendedor",
        teamId: "team-norte",
      });
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
