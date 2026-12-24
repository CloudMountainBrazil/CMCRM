import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShellData } from "../../shell/useSession.js";
import type { UserDto } from "../../api/users-teams.js";

const { listUsersMock, listPerfisMock } = vi.hoisted(() => ({
  listUsersMock: vi.fn(),
  listPerfisMock: vi.fn(),
}));

vi.mock("../../api/users-teams.js", () => ({
  listUsers: listUsersMock,
  listTeams: vi.fn().mockResolvedValue([]),
  listPermissionProfiles: listPerfisMock.mockResolvedValue([]),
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

vi.mock("../../api/password-policy.js", () => ({
  getPasswordPolicy: vi.fn().mockResolvedValue({
    politica: {
      comprimento_minimo: 12,
      historico_de_reuso: 5,
      validade_em_dias: 0,
      exigir_maiuscula: true,
      exigir_minuscula: true,
      exigir_numero: true,
      exigir_especial: false,
    },
    limites: {
      comprimento_minimo: { minimo: 8, maximo: 128 },
      historico_de_reuso: { minimo: 0, maximo: 24 },
      validade_em_dias: { minimo: 0, maximo: 3650 },
    },
  }),
  updatePasswordPolicy: vi.fn(),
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
  it("conta local inativa tem Reativar; conta vinculada tem 'Abrir o CMIaM'", async () => {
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

    expect(screen.queryByRole("button", { name: "Ações do usuário Conta Vinculada" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ações do usuário Conta Local" }));
    expect(await screen.findByRole("menuitem", { name: "Reativar" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("link", { name: "Abrir o CMIaM: Conta Vinculada" })).toHaveAttribute(
      "href",
      "https://cmiam.example.test/admin/pessoas",
    );
    expect(screen.queryByRole("link", { name: "Abrir o CMIaM: Conta Local" })).toBeNull();
  });

  it("conta ativa vinculada não tem Desativar nem Remover (só a liberação); a local continua tendo", async () => {
    listUsersMock
      .mockReset()
      .mockResolvedValue([
        { ...BASE, id: "vinc", name: "Conta Vinculada", status: "ativo", linkedToCmiam: true },
      ]);
    const { unmount } = render(<AdminUsersPage />);
    expect(
      await screen.findByRole("link", { name: "Abrir o CMIaM: Conta Vinculada" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ações do usuário Conta Vinculada" }));
    expect(
      await screen.findByRole("menuitem", { name: "Liberar acesso temporário" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Desativar" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Remover" })).toBeNull();
    await userEvent.keyboard("{Escape}");
    unmount();

    listUsersMock
      .mockReset()
      .mockResolvedValue([
        { ...BASE, id: "local", name: "Conta Local", status: "ativo", linkedToCmiam: false },
      ]);
    render(<AdminUsersPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Ações do usuário Conta Local" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Desativar" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Remover" })).toBeInTheDocument();
  });

  it("política de senha é só leitura, com 'Abrir o CMIaM'", async () => {
    listUsersMock.mockReset().mockResolvedValue([]);
    render(<AdminUsersPage initialTab="senha" />);
    expect(await screen.findByLabelText("Comprimento mínimo")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Salvar política" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Abrir o CMIaM" }).length).toBeGreaterThan(0);
  });

  it("mostra último acesso, segundo fator e origem; sem dado, 'Não informado'; busca sem acento", async () => {
    listUsersMock.mockReset().mockResolvedValue([
      {
        ...BASE,
        id: "a",
        name: "Álvaro Souza",
        email: "alvaro@empresaazul.test",
        status: "ativo",
        cmiamIdentity: {
          status: "active",
          mfaEnrolled: true,
          origin: null,
          authSource: "directory",
          lastLoginAt: null,
        },
      },
      { ...BASE, id: "b", name: "Bia Lima", email: "bia@empresaazul.test", status: "ativo" },
    ]);
    render(<AdminUsersPage />);
    expect((await screen.findAllByText("Cadastrado")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Diretório").length).toBeGreaterThan(0);
    // Bia não tem dado do CMIaM: segundo fator e origem.
    expect(screen.getAllByRole("cell", { name: "Não informado" })).toHaveLength(2);
    expect(screen.getAllByRole("cell", { name: "Sem registro" })).toHaveLength(2);

    await userEvent.type(screen.getByLabelText("Buscar por nome ou e-mail"), "alvaro");
    expect(screen.queryByText("Bia Lima")).toBeNull();
    expect(screen.getByText("Álvaro Souza")).toBeInTheDocument();
  });
});

describe("AdminUsersPage — Perfis de acesso em consulta", () => {
  it("não manda marcar nada numa tela só de leitura, nem mostra data interna", async () => {
    listUsersMock.mockResolvedValue([]);
    listPerfisMock.mockResolvedValue([
      { id: "p1", name: "Vendas", isSystem: false, userCount: 0, capabilities: [] },
    ]);
    render(<AdminUsersPage />);
    await userEvent.click(await screen.findByRole("tab", { name: /Perfis de acesso/ }));
    expect(await screen.findByRole("heading", { name: /Vendas/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/marque|\d{2}\/\d{2}\/\d{4}/i);
  });
});
