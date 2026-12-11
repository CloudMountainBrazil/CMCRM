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
 * CMCRM-049 (QA F4, reteste R4, 10/11/2026) — quarta rodada do mesmo defeito: a pilha
 * `flex-col` de botões (resolvida no reteste R2) virou, abaixo de `sm`, um único gatilho com
 * menu suspenso (reteste R3) — mas esse gatilho ainda era um `Button` com o TEXTO "Ações", que
 * cortava em 390px (achado real: x=341–403, aparece "Aç"). Esta rodada troca o texto por ícone
 * ("⋯", `RowActionsMenu` em `pages/admin/ui.tsx`) com `aria-label` próprio por linha
 * ("Ações do usuário <nome>") — mesmas ações, mesmos componentes, só o rótulo visível que
 * sai.
 *
 * jsdom não aplica `@media` (`vitest.config.ts` roda com `css: false`), então não dá para
 * provar visibilidade real em 390px aqui — mesma limitação já registrada em
 * `AppBar.test.tsx`. A prova possível, e a que importa para não regredir: (1) as duas
 * variantes têm o par de classes Tailwind certo, cada uma só LIGANDO o próprio `display`,
 * nunca desligando o que a outra ligou; (2) o menu realmente abre o MESMO diálogo que o botão
 * largo abriria, pelo mesmo componente, não uma cópia da lógica; (3) o gatilho é alcançável
 * pelo `aria-label`, não por texto visível (o ponto desta rodada).
 */
describe("AdminUsersPage — menu de ações estreito x pilha de botões larga (CMCRM-049, reteste R4)", () => {
  it("a pilha larga só liga em sm, o menu estreito só liga abaixo de sm", async () => {
    setup();
    render(<AdminUsersPage />);

    const wideButton = await screen.findByRole("button", { name: "Desativar" });
    const wideWrapper = wideButton.closest("div");
    expect(wideWrapper?.className).toContain("hidden");
    expect(wideWrapper?.className).toContain("sm:flex");

    const menuTrigger = screen.getByRole("button", { name: `Ações do usuário ${USER.name}` });
    const narrowWrapper = menuTrigger.closest("div");
    expect(narrowWrapper?.className).toContain("flex");
    expect(narrowWrapper?.className).toContain("sm:hidden");
    // tokens exatos, não substring: "sm:hidden" contém "hidden" como texto, mas a classe
    // precisa SÓ desligar abaixo de `sm` — nunca ter o token solto "hidden" (sempre oculto).
    expect(narrowWrapper?.className.split(/\s+/)).not.toContain("hidden");
  });

  it("o menu 'Ações' lista as mesmas ações e abre o mesmo diálogo de Desativar", async () => {
    const user = userEvent.setup();
    setup();
    render(<AdminUsersPage />);

    await screen.findByRole("button", { name: "Desativar" });

    await user.click(screen.getByRole("button", { name: `Ações do usuário ${USER.name}` }));

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Editar acesso" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Redefinir senha" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Remover" })).toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: "Desativar" }));

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: `Desativar ${USER.name}` })).toBeInTheDocument(),
    );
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
