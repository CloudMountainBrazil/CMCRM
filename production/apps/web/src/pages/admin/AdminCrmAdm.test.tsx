import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const { apiGetMock, sessaoMock } = vi.hoisted(() => ({ apiGetMock: vi.fn(), sessaoMock: vi.fn() }));
vi.mock("../../api/client.js", async (original) => ({
  ...(await original<typeof import("../../api/client.js")>()),
  apiGet: apiGetMock,
}));
vi.mock("../../auth/sessao.js", async (original) => ({
  ...(await original<typeof import("../../auth/sessao.js")>()),
  getActiveUser: sessaoMock,
}));

// A casca real (AppShellLayout) consulta `matchMedia`, que o jsdom não tem.
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: (consulta: string) => ({
    matches: false,
    media: consulta,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

const { RouterProvider } = await import("@tanstack/react-router");
const { router } = await import("../../router.js");
const { GRUPOS } = await import("./grupos.js");

const URL_CMIAM = "https://iam.exemplo.test/admin?look=cmcrm";

interface Cenario {
  role: "org_admin" | "member";
  capabilities?: string[];
  managed?: boolean;
}

function usuario(id: string, nome: string) {
  return {
    id,
    name: nome,
    email: `${id}@empresa.test`,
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
}

/** O servidor de mentira: só o que a casca e a Administração pedem; o resto volta vazio. */
function servidor({ role, capabilities = [], managed = false }: Cenario) {
  apiGetMock.mockImplementation(async (caminho: string) => {
    if (caminho === "/session") {
      return {
        organization: { id: "o", name: "Org", slug: "org" },
        user: {
          id: "u",
          email: "a@empresa.test",
          name: "Admin",
          role,
          status: "active",
          phone: null,
          jobTitle: null,
          capabilities,
        },
        cmiamAdminUrl: role === "org_admin" && managed ? URL_CMIAM : null,
      };
    }
    if (caminho === "/organizations/me") {
      return {
        id: "o",
        name: "Org",
        slug: "org",
        emailSignatureTemplate: null,
        uploadMaxBytes: 1024,
      };
    }
    if (caminho.startsWith("/users")) {
      return ["a", "b", "c", "d", "e", "f"].map((id) => usuario(id, `Pessoa ${id}`));
    }
    if (caminho === "/jobs/active") return { batchJobs: [], aiJobs: [] };
    if (caminho === "/integrations/catalog") return { unlocked: { proposals: false } };
    return [];
  });
}

const sessoes = () => apiGetMock.mock.calls.filter(([c]) => c === "/session").length;

async function abrir(caminho: string) {
  await router.navigate({ to: caminho });
  render(<RouterProvider router={router} />);
}

const espera = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("CRM-ADM — Administração (HML58)", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    sessaoMock.mockResolvedValue({ access_token: "t" });
  });
  afterEach(() => cleanup());

  /**
   * (a) Laço: `useShellData` é estado local e cada componente que o chama faz as suas sete
   * chamadas. A tabela de usuários o chamava em cada linha (menu + cinco diálogos, na pilha
   * larga e no menu estreito), então o número de `/session` crescia com a lista. O normal da
   * casca é 3 a 5 (casca, guarda, layout, página).
   */
  it("(a) /app/admin/users: no máximo 5 chamadas a /session em 6 s, com 6 usuários na lista", async () => {
    servidor({ role: "org_admin" });
    await abrir("/app/admin/users");
    await waitFor(() => expect(screen.getAllByText(/Pessoa a/).length).toBeGreaterThan(0), {
      timeout: 25000,
    });
    await espera(6000);
    expect(sessoes()).toBeLessThanOrEqual(5);
  }, 40000);

  const caminhos = [...GRUPOS.flatMap((g) => g.pages.map((p) => p.path)), "/app/admin/teams"];
  it.each(caminhos)(
    "(a) %s: no máximo 5 chamadas a /session",
    async (caminho) => {
      servidor({ role: "org_admin" });
      await abrir(caminho);
      await espera(1500);
      expect(sessoes()).toBeLessThanOrEqual(5);
      expect(sessoes()).toBeGreaterThanOrEqual(1);
    },
    15000,
  );

  /** (b) a raiz da Administração. */
  it("(b) /app/admin abre a primeira tela da Administração do administrador", async () => {
    servidor({ role: "org_admin" });
    await abrir("/app/admin");
    await waitFor(() => expect(router.state.location.pathname).toBe(GRUPOS[0]!.pages[0]!.path));
    expect(screen.queryByText("Página não encontrada")).not.toBeInTheDocument();
  });

  it("(b) /app/admin para o Gestor (só IA) abre a primeira tela de IA, não 'Sem acesso'", async () => {
    servidor({ role: "member", capabilities: ["ai.governance"] });
    await abrir("/app/admin");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/app\/admin\/ai\//));
    expect(screen.queryByText("Página não encontrada")).not.toBeInTheDocument();
  });

  it("(b) /app/admin para perfil sem nenhuma seção diz que não há acesso", async () => {
    servidor({ role: "member" });
    await abrir("/app/admin");
    expect(await screen.findByText("Sem acesso à Administração")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/app/admin");
  });

  /**
   * (c) modo managed x local.
   * Limite de 15 s só nestes três (25/12/2026): a tela de usuários é lenta de montar no jsdom e
   * passa dos 5 s padrão com a máquina cheia. Também lento na a233bbc4 (6,1 s sozinho).
   */
  it("(c) managed: sem Convidar nem Editar acesso locais; texto em pt-BR e link para o CMIaM", async () => {
    servidor({ role: "org_admin", managed: true });
    await abrir("/app/admin/users");
    const aviso = await screen.findByTestId("aviso-gerido-cmiam");
    expect(aviso).toHaveTextContent("são geridos no CMIaM");
    expect(screen.getByRole("link", { name: "Abrir o CMIaM" })).toHaveAttribute(
      "href",
      URL_CMIAM.replace("/admin?", "/admin/pessoas?"),
    );
    expect(screen.queryByRole("button", { name: "Convidar usuário" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar acesso" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Promover|Rebaixar)/ })).not.toBeInTheDocument();
  }, 15_000);

  it("(c) managed: o acesso ao CMIaM é um botão com a logo oficial, mesmo destino, abre em nova aba", async () => {
    servidor({ role: "org_admin", managed: true });
    await abrir("/app/admin/users");
    const botao = await screen.findByTestId("abrir-cmiam");
    expect(botao).toHaveAttribute("href", URL_CMIAM.replace("/admin?", "/admin/pessoas?"));
    expect(botao).toHaveAttribute("target", "_blank");
    expect(botao).toHaveAccessibleName("Abrir o CMIaM");
    const logo = screen.getByRole("img", { name: "Logo do CMIaM" });
    expect(botao).toContainElement(logo);
    expect(logo.getAttribute("src")).toMatch(/cmiam-logo-light.*\.svg/);
  }, 15_000);

  it("(c) local: igual a hoje — Convidar e Editar acesso presentes, sem aviso do CMIaM", async () => {
    servidor({ role: "org_admin", managed: false });
    await abrir("/app/admin/users");
    expect(await screen.findByRole("button", { name: "Convidar usuário" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Editar acesso" }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("aviso-gerido-cmiam")).not.toBeInTheDocument();
  }, 15_000);
});
