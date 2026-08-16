import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { RouteErrorFallback } from "./RouteErrorFallback.js";

vi.mock("@sentry/react", () => ({ captureException: vi.fn() }));

/**
 * Doc 18 §2 Fase 2, item 1 — critério de aceite: "uma exceção forçada numa página não
 * derruba o app inteiro, mostra fallback com opção de recuperar/voltar". Reproduz a MESMA
 * topologia de `router.ts` (rota-layout com chrome persistente + rotas filhas via
 * `<Outlet/>`) num router isolado, e liga `defaultErrorComponent`/`defaultOnCatch` do
 * mesmo jeito — prova o mecanismo real, sem depender de sessão OIDC/AppShellLayout
 * completo (fora do escopo deste teste de unidade).
 */
function ShellLayout() {
  return (
    <div>
      <nav data-testid="persistent-nav">Menu sempre visível</nav>
      <Outlet />
    </div>
  );
}

function BoomPage(): never {
  throw new Error("falha forçada de render para teste");
}

function OkPage() {
  return <div data-testid="ok-page">Conteúdo normal</div>;
}

function buildTestRouter(initialPath: string) {
  const rootRoute = createRootRoute({ component: ShellLayout });
  const okRoute = createRoute({ getParentRoute: () => rootRoute, path: "/ok", component: OkPage });
  const boomRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/boom",
    component: BoomPage,
  });
  const routeTree = rootRoute.addChildren([okRoute, boomRoute]);

  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    defaultErrorComponent: RouteErrorFallback,
    defaultOnCatch: () => {
      // mesmo callback de router.ts real (captura ao GlitchTip/Sentry) — mockado acima.
    },
  });
}

describe("RouteErrorFallback via defaultErrorComponent", () => {
  it("mostra o fallback e mantém o chrome persistente quando uma rota lança em render", async () => {
    // Router real emite avisos esperados no console ao capturar o erro (mesmo
    // comportamento documentado do CatchBoundary) — silenciado só para não poluir a saída
    // do teste, a asserção real está no DOM abaixo.
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const router = buildTestRouter("/boom");
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByText("Algo deu errado nesta tela")).toBeInTheDocument();
    });
    // O app não "derrubou" — o chrome (nav) da rota pai continua no DOM ao lado do fallback.
    expect(screen.getByTestId("persistent-nav")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar para o início" })).toBeInTheDocument();

    consoleWarn.mockRestore();
    consoleError.mockRestore();
  });

  it("uma rota sem erro renderiza normalmente (controle negativo)", async () => {
    const router = buildTestRouter("/ok");
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByTestId("ok-page")).toBeInTheDocument();
    });
    expect(screen.queryByText("Algo deu errado nesta tela")).not.toBeInTheDocument();
  });
});
