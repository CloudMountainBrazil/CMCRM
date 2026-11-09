import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { RouteNotFound } from "./RouteNotFound.js";

/**
 * U-CRMA-12 (CMCRM-012) — critério de aceite: uma rota não casada mostra página 404 em
 * pt-BR dentro do shell (não o "Not Found" em inglês do TanStack Router), com link de
 * volta. Mesma topologia de `router.errorBoundary.test.tsx`: rota-layout com chrome
 * persistente + rotas filhas via `<Outlet/>`, router isolado.
 */
function ShellLayout() {
  return (
    <div>
      <nav data-testid="persistent-nav">Menu sempre visível</nav>
      <Outlet />
    </div>
  );
}

function OkPage() {
  return <div data-testid="ok-page">Conteúdo normal</div>;
}

function buildTestRouter(initialPath: string) {
  const rootRoute = createRootRoute({ component: ShellLayout });
  const okRoute = createRoute({ getParentRoute: () => rootRoute, path: "/ok", component: OkPage });
  const routeTree = rootRoute.addChildren([okRoute]);

  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    defaultNotFoundComponent: RouteNotFound,
  });
}

describe("RouteNotFound via defaultNotFoundComponent", () => {
  it("mostra a página 404 em pt-BR e mantém o chrome quando a rota não casa", async () => {
    const router = buildTestRouter("/rota-que-nao-existe");
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByText("Página não encontrada")).toBeInTheDocument();
    });
    // Não cai no fallback padrão em inglês do TanStack Router.
    expect(screen.queryByText("Not Found")).not.toBeInTheDocument();
    // O app não "derrubou" — o chrome (nav) da rota raiz continua no DOM ao lado do fallback.
    expect(screen.getByTestId("persistent-nav")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar para o Meu Dia" })).toBeInTheDocument();
  });

  it("uma rota existente renderiza normalmente (controle negativo)", async () => {
    const router = buildTestRouter("/ok");
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(screen.getByTestId("ok-page")).toBeInTheDocument();
    });
    expect(screen.queryByText("Página não encontrada")).not.toBeInTheDocument();
  });
});
