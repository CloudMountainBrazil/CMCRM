import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { ShellUser } from "../../shell/useSession.js";

/**
 * CRM-L3 (item 1): o Administrador com perfil Diretor Comercial (`business.write` no catálogo)
 * via "Esta área é restrita…" em Pipelines e etapas. A página decidia pelo PRÓPRIO `useShellData()`
 * (sete chamadas; `user` nulo até todas voltarem, e para sempre se uma falhasse). Agora decide pelo
 * usuário que `GuardaAdmin` já resolveu. Aqui `useShellData` devolve `user: null` — a falha de uma das
 * chamadas — e a página, dentro da guarda, não pode se declarar restrita.
 */
vi.mock("../../shell/useSession.js", async (original) => ({
  ...(await original<typeof import("../../shell/useSession.js")>()),
  useShellData: () => ({
    organization: null,
    user: null,
    navCounts: { communications: 0, approvals: 0, leads: 0, messages: 0 },
    presalesConfigured: false,
    cmiamAdminUrl: null,
    loading: false,
    indisponivel: true,
    motivoDaIndisponibilidade: "falhou",
  }),
}));
vi.mock("./AdminLayout.js", () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../api/pipelines.js", async (original) => ({
  ...(await original<typeof import("../../api/pipelines.js")>()),
  listPipelines: () =>
    Promise.resolve([{ id: "p1", name: "Funil Comercial", isDefault: true, stages: [] }]),
}));

const { AdminPipelinesPage } = await import("./AdminPipelinesPage.js");
const { UsuarioDaAdministracao } = await import("./acesso.js");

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

function abrir(user: ShellUser) {
  return render(
    <UsuarioDaAdministracao.Provider value={user}>
      <AdminPipelinesPage />
    </UsuarioDaAdministracao.Provider>,
  );
}

describe("AdminPipelinesPage — guarda pela sessão que a rota já resolveu (CRM-L3)", () => {
  it("Administrador com perfil Diretor Comercial abre a tela, mesmo que o shell não tenha carregado", async () => {
    abrir(
      usuario({
        role: "org_admin",
        profileSlug: "diretor-comercial",
        capabilities: ["business.write"],
      }),
    );
    expect(await screen.findByText("Funil Comercial")).toBeInTheDocument();
    expect(screen.queryByText(/área é restrita/i)).toBeNull();
  });

  it("quem não tem business.write (Visualizador) segue vendo 'área restrita': a guarda não afrouxou", () => {
    abrir(usuario({ profileSlug: "visualizador", capabilities: ["reports.view"] }));
    expect(screen.getByText(/área é restrita/i)).toBeInTheDocument();
  });
});
