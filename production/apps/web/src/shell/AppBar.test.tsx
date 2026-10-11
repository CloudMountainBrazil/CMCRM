import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppBar } from "./AppBar.js";
import type { NavCounts } from "./useSession.js";

/**
 * `AppBar` chama `listNotifications()` ao montar (sino de notificações) — mesmo padrão de
 * `JobsFooter.test.tsx`: mockado para não depender de rede nem do timing da promise.
 */
vi.mock("../api/notifications.js", () => ({
  listNotifications: vi.fn().mockResolvedValue([]),
}));

/**
 * jsdom não implementa `ResizeObserver` — o Radix usa esse hook dentro de
 * `NavigationMenu.Viewport` (mesmo stub de `TopNav.test.tsx`).
 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

const NAV_COUNTS_ZERADO: NavCounts = { communications: 0, approvals: 0, leads: 0, messages: 0 };

/** Mesma topologia mínima de `TopNav.test.tsx`: uma rota-raiz que renderiza o componente sob teste. */
function renderAppBar() {
  function Chrome() {
    return (
      <AppBar
        navCounts={NAV_COUNTS_ZERADO}
        presalesConfigured={false}
        onOpenSearch={() => {}}
        theme="light"
        onToggleTheme={() => {}}
        onOpenCopilot={() => {}}
        copilotOpen={false}
        copilotPending={false}
        user={{
          id: "user-1",
          name: "Ana Souza",
          email: "ana.souza@empresa.com",
          role: "org_admin",
          phone: null,
          jobTitle: null,
        }}
      />
    );
  }
  const rootRoute = createRootRoute({ component: Chrome });
  const todayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/today",
    component: () => null,
  });
  const routeTree = rootRoute.addChildren([todayRoute]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/app/today"] }),
  });
  return render(<RouterProvider router={router} />);
}

/**
 * Fase 5 item (c): a casca nova (`AppBar` + `PageHeader`, decisão do dono de 11/10) não tinha
 * teste próprio — a única cobertura que existia (`TopNav.test.tsx`) mede o componente que saiu
 * de uso, não o que está no ar. `AppBar` hoje é "só menu e ações globais" (ver o cabeçalho do
 * componente): o item afirmativo aqui é a presença do menu de navegação e das ações globais
 * (busca, notificações, tema, usuário) — nenhuma delas é "a ação da tela", que agora vive em
 * `PageHeader` (`AppShellLayout.test.tsx`).
 */
describe("AppBar", () => {
  it("o menu de navegação aparece", async () => {
    renderAppBar();
    expect(await screen.findByRole("link", { name: "Meu Dia" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Administração" })).toBeInTheDocument();
  });

  it("as ações globais da barra aparecem: busca, notificações, tema e usuário", async () => {
    renderAppBar();
    await screen.findByRole("link", { name: "Meu Dia" });
    expect(
      screen.getByRole("button", { name: "Buscar ou executar um comando" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notificações" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alternar tema claro/escuro" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menu do usuário" })).toBeInTheDocument();
  });

  /**
   * Prova negativa complementar (decisão do dono, 11/10, terceira tentativa): o título e as
   * ações da TELA não vazaram de volta para a barra — `AppBar` não recebe `pageTitle` nem
   * `actions` como prop, então não há `<h1>` dentro dela.
   */
  it("não tem título de página — isso é responsabilidade do PageHeader, não da barra", async () => {
    renderAppBar();
    await screen.findByRole("link", { name: "Meu Dia" });
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });
});
