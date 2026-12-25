import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppBar } from "./AppBar.js";

vi.mock("../api/notifications.js", () => ({
  listNotifications: vi.fn().mockResolvedValue([]),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));

vi.mock("../api/base-url.js", () => ({ API_BASE_URL: "/api" }));

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const USUARIO = {
  id: "user-1",
  name: "Ana Souza",
  email: "ana.souza@empresa.com",
  role: "org_admin" as const,
  phone: null,
  jobTitle: null,
  capabilities: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("AppBar: Sair", () => {
  it("leva à entrada sem esperar o servidor, numa tela sem consulta periódica", async () => {
    window.sessionStorage.setItem(
      "cmcrm.sessao",
      JSON.stringify({ access_token: "acc", refresh_token: "ref", expira_em: Date.now() + 3e6 }),
    );
    // Servidor lento: o primeiro aviso só é respondido depois que a entrada apareceu.
    let responder: (r: Response) => void = () => {};
    const fetch = vi.fn((url: string) =>
      url.endsWith("/auth/cmiam/logout")
        ? new Promise<Response>((r) => (responder = r))
        : Promise.resolve(new Response(null)),
    );
    vi.stubGlobal("fetch", fetch);
    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const router = createRouter({
      routeTree: rootRoute.addChildren([
        createRoute({
          getParentRoute: () => rootRoute,
          path: "/app/today",
          component: () => (
            <>
              <AppBar
                navCounts={{ communications: 0, approvals: 0, leads: 0, messages: 0 }}
                presalesConfigured={false}
                onOpenSearch={() => {}}
                theme="light"
                onToggleTheme={() => {}}
                onOpenCopilot={() => {}}
                copilotOpen={false}
                copilotPending={false}
                user={USUARIO}
              />
              <p>dado do cliente</p>
            </>
          ),
        }),
        createRoute({
          getParentRoute: () => rootRoute,
          path: "/login",
          component: () => <h1>Entrada</h1>,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/app/today"] }),
    });
    render(<RouterProvider router={router} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Menu do usuário" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sair" }));

    expect(await screen.findByRole("heading", { name: "Entrada" })).toBeInTheDocument();
    expect(screen.queryByText("dado do cliente")).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("cmcrm.sessao")).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/auth/cmiam/logout"]);

    responder(new Response(null));
    await vi.waitFor(() =>
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        "/api/auth/cmiam/logout",
        "/api/auth/logout",
      ]),
    );
  });
});
