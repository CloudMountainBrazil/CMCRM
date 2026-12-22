import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ShellUser } from "../../shell/useSession.js";

const { listarMock, sessaoMock } = vi.hoisted(() => ({
  listarMock: vi.fn(),
  sessaoMock: vi.fn(),
}));

vi.mock("../../api/opportunities.js", async (original) => ({
  ...(await original<typeof import("../../api/opportunities.js")>()),
  listUnassignedOpportunities: listarMock,
}));
vi.mock("../../api/users-teams.js", async (original) => ({
  ...(await original<typeof import("../../api/users-teams.js")>()),
  listUsers: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<typeof import("../../shell/useSession.js")>()),
  useUsuarioDaSessao: sessaoMock,
}));

const { UnassignedOpportunitiesPage } = await import("./UnassignedOpportunitiesPage.js");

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

/** CRM-F (G-02): o Diretor leva 403 em `/opportunities/sem-dono` — a chamada nem pode sair. */
describe("fila Sem dono — guarda por perfil", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listarMock.mockResolvedValue([]);
  });

  it.each(["diretor-comercial", "visualizador"])("%s: sem acesso e sem chamar a API", (slug) => {
    sessaoMock.mockReturnValue({
      user: usuario({ profileSlug: slug }),
      loading: false,
      erro: null,
    });
    render(<UnassignedOpportunitiesPage />);
    expect(screen.getByText(/Sem acesso a esta fila/)).toBeInTheDocument();
    expect(listarMock).not.toHaveBeenCalled();
  });

  it.each([
    usuario({ profileSlug: "gestor-comercial" }),
    usuario({ profileSlug: "executivo-comercial" }),
    usuario({ role: "org_admin" }),
  ])("quem pode atribuir carrega a fila", async (user) => {
    sessaoMock.mockReturnValue({ user, loading: false, erro: null });
    render(<UnassignedOpportunitiesPage />);
    await vi.waitFor(() => expect(listarMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Sem acesso a esta fila/)).toBeNull();
  });
});
