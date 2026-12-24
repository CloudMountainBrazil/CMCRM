import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppBar } from "./AppBar.js";
import { ShellDataContext } from "./ShellDataContext.js";
import type { ShellData, ShellUser } from "./useSession.js";

vi.mock("../api/notifications.js", () => ({
  listNotifications: vi.fn().mockResolvedValue([]),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
// Os formulários buscam listas ao abrir; aqui só interessa que abram.
vi.mock("../api/client.js", async (original) => ({
  ...(await original<typeof import("../api/client.js")>()),
  apiGet: vi.fn().mockResolvedValue([]),
}));

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const USUARIO: ShellUser = {
  id: "user-1",
  name: "Ana Souza",
  email: "ana.souza@empresa.com",
  role: "org_admin",
  phone: null,
  jobTitle: null,
  capabilities: ["business.write"],
};

const SHELL = {
  user: USUARIO,
  navCounts: { communications: 0, approvals: 0, leads: 0, messages: 0 },
  presalesConfigured: false,
} as unknown as ShellData;

function renderBarra() {
  const rootRoute = createRootRoute({
    component: () => (
      <ShellDataContext.Provider value={SHELL}>
        <AppBar
          navCounts={SHELL.navCounts}
          presalesConfigured={false}
          onOpenSearch={() => {}}
          theme="light"
          onToggleTheme={() => {}}
          onOpenCopilot={() => {}}
          copilotOpen={false}
          copilotPending={false}
          user={USUARIO}
        />
      </ShellDataContext.Provider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

/** Meu Dia e as outras telas usam a mesma barra: os quatro itens de "Criar" abrem formulário. */
describe("AppBar — cada item do menu Criar abre o formulário", () => {
  it.each([
    ["Empresa", "Nova empresa"],
    ["Oportunidade", "Nova oportunidade"],
    ["Tarefa", "Nova tarefa"],
    ["Nota", "Nova nota"],
  ])("%s abre %s e fecha com Esc", async (item, titulo) => {
    const user = userEvent.setup();
    renderBarra();

    await user.click(await screen.findByRole("button", { name: "Criar" }));
    await user.click(await screen.findByRole("menuitem", { name: item }));

    const dialogo = await screen.findByRole("dialog", { name: titulo });
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
