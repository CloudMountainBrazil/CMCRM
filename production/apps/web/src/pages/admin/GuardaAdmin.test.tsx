import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ShellUser, UsuarioDaSessao } from "../../shell/useSession.js";

const { sessaoMock, pathnameMock, paginaMontou } = vi.hoisted(() => ({
  sessaoMock: vi.fn(),
  pathnameMock: vi.fn(),
  paginaMontou: vi.fn(),
}));

vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<typeof import("../../shell/useSession.js")>()),
  useUsuarioDaSessao: sessaoMock,
}));

/** `Outlet` é a página da Administração: se ela montar, é porque ela chamaria a API (403). */
vi.mock("@tanstack/react-router", () => ({
  Outlet: () => {
    paginaMontou();
    return <div>conteúdo da página</div>;
  },
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: pathnameMock() } }),
}));

const { GuardaAdmin } = await import("./GuardaAdmin.js");

function usuario(extra: Partial<ShellUser>): ShellUser {
  return {
    id: "u",
    name: "Pessoa",
    email: "p@empresa.com",
    role: "member",
    phone: null,
    jobTitle: null,
    capabilities: [],
    ...extra,
  };
}

function sessao(user: ShellUser | null, resto: Partial<UsuarioDaSessao> = {}) {
  sessaoMock.mockReturnValue({ user, loading: false, erro: null, ...resto });
}

/** CRM-F (G-01/G-02): rota direta sem permissão = "Sem acesso", e a página NEM MONTA. */
describe("GuardaAdmin", () => {
  beforeEach(() => {
    paginaMontou.mockClear();
    pathnameMock.mockReturnValue("/app/admin/users");
  });

  it.each([
    ["Visualizador", usuario({ profileSlug: "visualizador", capabilities: ["reports.view"] })],
    [
      "Executivo",
      usuario({ profileSlug: "executivo-comercial", capabilities: ["business.write"] }),
    ],
    ["Diretor", usuario({ profileSlug: "diretor-comercial", capabilities: [] })],
  ])("%s em /app/admin/users: Sem acesso e a página não monta", (_nome, user) => {
    sessao(user);
    render(<GuardaAdmin />);
    expect(screen.getByText(/Sem acesso a esta área/)).toBeInTheDocument();
    expect(screen.getByText(/Administrador da organização/)).toBeInTheDocument();
    expect(paginaMontou).not.toHaveBeenCalled();
  });

  it("Gestor com ai.governance: abre IA, mas /users é Sem acesso", () => {
    const gestor = usuario({ profileSlug: "gestor-comercial", capabilities: ["ai.governance"] });
    sessao(gestor);
    pathnameMock.mockReturnValue("/app/admin/ai/usage");
    const { unmount } = render(<GuardaAdmin />);
    expect(screen.getByText("conteúdo da página")).toBeInTheDocument();
    unmount();
    paginaMontou.mockClear();
    pathnameMock.mockReturnValue("/app/admin/users");
    render(<GuardaAdmin />);
    expect(screen.getByText(/Sem acesso a esta área/)).toBeInTheDocument();
    expect(paginaMontou).not.toHaveBeenCalled();
  });

  it("org_admin abre qualquer página", () => {
    sessao(usuario({ role: "org_admin" }));
    render(<GuardaAdmin />);
    expect(screen.getByText("conteúdo da página")).toBeInTheDocument();
  });

  it("sessão ainda carregando: esqueleto, nem a página nem o 'Sem acesso'", () => {
    sessaoMock.mockReturnValue({ user: null, loading: true, erro: null });
    render(<GuardaAdmin />);
    expect(screen.getByTestId("guarda-admin-carregando")).toBeInTheDocument();
    expect(paginaMontou).not.toHaveBeenCalled();
  });

  it("falha ao ler a sessão: banner de erro, não 'Sem acesso' (ninguém sabe a permissão)", () => {
    sessaoMock.mockReturnValue({
      user: null,
      loading: false,
      erro: "Não foi possível carregar a sua sessão.",
    });
    render(<GuardaAdmin />);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar a sua sessão.");
    expect(screen.queryByText(/Sem acesso/)).toBeNull();
  });
});
