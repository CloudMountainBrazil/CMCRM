import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }));
vi.mock("../../api/client.js", async (original) => ({
  ...(await original<typeof import("../../api/client.js")>()),
  apiGet: apiGetMock,
}));

const { GuardaAdmin } = await import("./GuardaAdmin.js");
const { PageViewport } = await import("../AppShellLayout.js");
const { PageChromeProvider, usePageChrome } = await import("../../shell/PageChromeContext.js");

/** Mesma publicação que o `AdminLayout` faz: a Administração ocupa a altura toda e esconde o título do shell. */
function PaginaDeAdmin() {
  usePageChrome({ fills: true, hideHeader: true });
  return <div data-testid="pagina-admin">Administração</div>;
}

function Casca() {
  return (
    <PageChromeProvider>
      <PageViewport pageTitle="Administração">
        <Outlet />
      </PageViewport>
    </PageChromeProvider>
  );
}

function montar() {
  const root = createRootRoute();
  const app = createRoute({ getParentRoute: () => root, path: "/app", component: Casca });
  const guarda = createRoute({
    getParentRoute: () => app,
    id: "admin-guarda",
    component: GuardaAdmin,
  });
  const pagina = createRoute({
    getParentRoute: () => guarda,
    path: "/admin/organization",
    component: PaginaDeAdmin,
  });
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([guarda.addChildren([pagina])])]),
    history: createMemoryHistory({ initialEntries: ["/app/admin/organization"] }),
  });
  render(<RouterProvider router={router} />);
}

/**
 * CRM-F2 (HML54): para o Administrador, toda rota `/app/admin/*` ficava no esqueleto para sempre
 * (186 chamadas a `/session` em 6 s). A página publica `fills: true`, o `PageViewport` mudava a
 * forma da árvore e REMONTAVA o `<Outlet/>` (e com ele a guarda); durante o esqueleto a página
 * desmontava, o chrome voltava ao vazio e a árvore mudava de novo — laço. A guarda busca a
 * sessão UMA vez, não importa quantas vezes o chrome da página mude.
 */
describe("GuardaAdmin sob a casca real (PageViewport)", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiGetMock.mockResolvedValue({
      organization: { id: "o", name: "Org", slug: "org" },
      user: {
        id: "u",
        email: "a@empresa.com",
        name: "Admin",
        role: "org_admin",
        status: "active",
        phone: null,
        jobTitle: null,
        capabilities: [],
      },
    });
  });

  it("chama /session uma única vez e mostra a página de administração", async () => {
    montar();
    await waitFor(() => expect(screen.getByTestId("pagina-admin")).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.getByTestId("pagina-admin")).toBeInTheDocument();
    const sessoes = apiGetMock.mock.calls.filter(([caminho]) => caminho === "/session");
    expect(sessoes).toHaveLength(1);
  });
});
