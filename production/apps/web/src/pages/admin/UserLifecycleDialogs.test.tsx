import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RemoveUserDialog, SetRoleButton } from "./UserLifecycleDialogs.js";
import type { UserDto } from "../../api/users-teams.js";

/**
 * CMCRM-F4-011 (QA F4, 10/11/2026): "Promover a Administrador"/"Rebaixar a membro" agiam no
 * primeiro clique, sem confirmação — `POST /users/:id/role` disparava direto. Agora pede
 * confirmação citando o nome do usuário antes de chamar a API, mesmo padrão de
 * `ResetPasswordButton` (Dialog com Cancelar/confirmar).
 */
const { setUserRoleMock, previaMock } = vi.hoisted(() => ({
  setUserRoleMock: vi.fn(),
  previaMock: vi.fn(),
}));

vi.mock("../../api/users-teams.js", () => ({
  setUserRole: setUserRoleMock,
  previaDaRemocao: previaMock,
}));
vi.mock("../../shell/useSession.js", () => ({
  useShellData: () => ({ user: { role: "org_admin" } }),
}));

function buildUser(overrides: Partial<UserDto> = {}): UserDto {
  return {
    id: "user-1",
    name: "Carlos Membro",
    email: "carlos@empresaazul.test",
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
    ...overrides,
  };
}

describe("SetRoleButton — confirmação antes de promover/rebaixar (CMCRM-F4-011)", () => {
  beforeEach(() => {
    setUserRoleMock.mockReset().mockResolvedValue(undefined);
  });

  it("clicar em 'Promover a Administrador' NÃO chama a API direto — abre confirmação citando o nome", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<SetRoleButton user={buildUser()} onDone={onDone} />);

    await user.click(screen.getByRole("button", { name: "Promover a Administrador" }));
    expect(setUserRoleMock).not.toHaveBeenCalled();
    expect(screen.getByText("Promover a Administrador Carlos Membro?")).toBeInTheDocument();

    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Promover a Administrador" }));

    expect(setUserRoleMock).toHaveBeenCalledWith("user-1", "org_admin");
  });

  it("cancelar a confirmação não chama a API", async () => {
    const user = userEvent.setup();
    render(<SetRoleButton user={buildUser()} onDone={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Promover a Administrador" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(setUserRoleMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("usuário org_admin mostra 'Rebaixar a membro' e confirma com o texto certo", async () => {
    const user = userEvent.setup();
    render(<SetRoleButton user={buildUser({ role: "org_admin" })} onDone={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Rebaixar a membro" }));
    expect(screen.getByText("Rebaixar a membro Carlos Membro?")).toBeInTheDocument();
  });
});

describe("RemoveUserDialog — aviso de homônimo antes de confirmar", () => {
  it("mostra onde o nome pode continuar aparecendo", async () => {
    previaMock.mockReset().mockResolvedValue({ podeFicar: ["há outro cadastro com o mesmo nome"] });
    render(<RemoveUserDialog user={buildUser()} users={[]} onDone={vi.fn()} open />);

    expect(await screen.findByText("há outro cadastro com o mesmo nome")).toBeInTheDocument();
    expect(previaMock).toHaveBeenCalledWith("user-1");
  });
});
