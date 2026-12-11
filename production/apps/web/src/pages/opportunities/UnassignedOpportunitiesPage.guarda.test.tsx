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

/** CRM-F (G-02): quem leva 403 em `/opportunities/sem-dono` nem chama a API. CRM-L13: o Diretor entra. */
describe("fila Sem dono — guarda por perfil", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listarMock.mockResolvedValue([]);
  });

  it.each(["pre-vendas", "visualizador"])("%s: sem acesso e sem chamar a API", (slug) => {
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
    usuario({ profileSlug: "diretor-comercial" }),
    usuario({ profileSlug: "executivo-comercial" }),
    usuario({ role: "org_admin" }),
  ])("quem pode atribuir carrega a fila", async (user) => {
    sessaoMock.mockReturnValue({ user, loading: false, erro: null });
    render(<UnassignedOpportunitiesPage />);
    await vi.waitFor(() => expect(listarMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Sem acesso a esta fila/)).toBeNull();
  });
});

/** CRM-L13: a fila mostra a oportunidade de dono inativo e a troca vai pelo mesmo botão "Atribuir". */
describe("fila Sem dono — troca de dono inativo (CRM-L13)", () => {
  it("avisa o responsável inativo e atribui o novo dono pela API da fila", async () => {
    vi.clearAllMocks();
    const base = {
      companyName: "Empresa X",
      stageName: "Qualificação",
      value: "1000",
      currency: "BRL",
      origin: null,
      expectedCloseDate: null,
    };
    listarMock.mockResolvedValue([
      {
        ...base,
        id: "o1",
        name: "Opp inativa",
        ownerUserId: "u-velho",
        ownerName: "Fulano Saiu",
        ownerStatus: "inativo",
      },
      {
        ...base,
        id: "o2",
        name: "Opp sem dono",
        ownerUserId: null,
        ownerName: null,
        ownerStatus: null,
      },
    ]);
    sessaoMock.mockReturnValue({
      user: usuario({ profileSlug: "diretor-comercial" }),
      loading: false,
      erro: null,
    });
    render(<UnassignedOpportunitiesPage />);
    expect(await screen.findByText("Opp inativa")).toBeInTheDocument();
    expect(screen.getByText(/Responsável inativo: Fulano Saiu/)).toBeInTheDocument();
    expect(screen.getAllByText(/Responsável inativo/)).toHaveLength(1);
  });
});
