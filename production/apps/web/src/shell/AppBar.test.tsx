import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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
import type { NavCounts, ShellUser } from "./useSession.js";

// Queries que a rota de destino recebeu nas navegações (conferida no teste de teclado).
const buscaRecebida: { todas: Record<string, unknown>[] } = { todas: [] };

/**
 * `AppBar` chama `listNotifications()` ao montar (sino de notificações) — mesmo padrão de
 * `JobsFooter.test.tsx`: mockado para não depender de rede nem do timing da promise.
 */
const avisos = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
vi.mock("../api/notifications.js", () => avisos);
avisos.listNotifications.mockResolvedValue([]);
avisos.markNotificationRead.mockResolvedValue({});
avisos.markAllNotificationsRead.mockResolvedValue({ marked: 0 });

/**
 * jsdom não implementa `ResizeObserver` — o Radix usa esse hook dentro de
 * `NavigationMenu.Viewport` (mesmo stub que já existia em `TopNav.test.tsx`,
 * aposentado na Fase 4, etapa C1, 12/10/2026).
 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

const NAV_COUNTS_ZERADO: NavCounts = { communications: 0, approvals: 0, leads: 0, messages: 0 };

/** Mesma topologia mínima que `TopNav.test.tsx` usava (aposentado na Fase 4, 12/10/2026): uma rota-raiz que renderiza o componente sob teste. */
const USUARIO_ADMIN: ShellUser = {
  id: "user-1",
  name: "Ana Souza",
  email: "ana.souza@empresa.com",
  role: "org_admin",
  phone: null,
  jobTitle: null,
  capabilities: [],
};

function renderAppBar(user: ShellUser = USUARIO_ADMIN, caminho = "/app/today") {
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
        user={user}
      />
    );
  }
  const Raiz = () => (
    <>
      <Chrome />
      <Outlet />
    </>
  );
  const rootRoute = createRootRoute({ component: Raiz });
  const todayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/today",
    component: () => null,
  });
  // CMPCP item 3: a tela de destino do aviso de aceite; guarda a query para o teste conferir.
  const oppRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/opportunities/$opportunityId",
    validateSearch: (search: Record<string, unknown>) => {
      buscaRecebida.todas.push(search);
      return {
        ganhar: search.ganhar === 1 || search.ganhar === "1" ? true : undefined,
      };
    },
    component: () => <div data-testid="destino-oportunidade" />,
  });
  const routeTree = rootRoute.addChildren([todayRoute, oppRoute]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [caminho] }),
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
  it("LOTE23: página dentro de um grupo marca o grupo na barra", async () => {
    renderAppBar(undefined, "/app/opportunities");
    const vendas = await screen.findByRole("button", { name: "Vendas" });
    expect(vendas).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "Trabalho" })).not.toHaveAttribute("aria-current");
  });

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

  /**
   * Fase 1 do contrato "feedbacks do dono 12/10": abaixo de 1520px a barra larga some e a
   * gaveta (`NavDrawer.tsx`) é o único caminho até o menu. jsdom não aplica CSS de largura —
   * o botão existe sempre no DOM, quem o esconde por largura é o `min-[1520px]:hidden`. A
   * prova aqui é a gaveta em si: abrir mostra os mesmos itens da barra larga, clicar fecha,
   * Esc fecha e devolve o foco ao botão que abriu.
   */
  it("o clique que vem depois de o ponteiro abrir o menu não o fecha; o seguinte fecha", async () => {
    const user = userEvent.setup();
    renderAppBar();
    const trabalho = await screen.findByRole("button", { name: "Trabalho" });
    await user.hover(trabalho);
    await waitFor(() => expect(trabalho).toHaveAttribute("aria-expanded", "true"));
    await user.click(trabalho);
    expect(trabalho).toHaveAttribute("aria-expanded", "true");
    await user.click(trabalho);
    expect(trabalho).toHaveAttribute("aria-expanded", "false");
  });

  it("o botão Abrir menu existe e abre a gaveta com os mesmos itens da barra larga", async () => {
    const user = userEvent.setup();
    renderAppBar();

    const botaoAbrir = await screen.findByRole("button", { name: "Abrir menu" });
    await user.click(botaoAbrir);

    const gaveta = await screen.findByRole("dialog", { name: "Menu" });
    expect(within(gaveta).getByRole("link", { name: "Meu Dia" })).toBeInTheDocument();
    expect(within(gaveta).getByRole("link", { name: "Calendário" })).toBeInTheDocument();
    expect(within(gaveta).getByRole("link", { name: "E-mail" })).toBeInTheDocument();
    expect(within(gaveta).getByRole("link", { name: "Administração" })).toBeInTheDocument();
    // "Propostas" exige `presalesConfigured` (gate de `requiresPresales`) — `renderAppBar`
    // monta com `presalesConfigured: false`, então não pode aparecer nem na barra nem na
    // gaveta: a mesma condição, não uma lista reescrita à mão.
    expect(within(gaveta).queryByRole("link", { name: "Propostas" })).not.toBeInTheDocument();
  });

  it("clicar num item da gaveta fecha a gaveta", async () => {
    const user = userEvent.setup();
    renderAppBar();
    await user.click(await screen.findByRole("button", { name: "Abrir menu" }));
    const gaveta = await screen.findByRole("dialog", { name: "Menu" });

    await user.click(within(gaveta).getByRole("link", { name: "Calendário" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
    });
  });

  /**
   * Contrato 1B-C5 (feedbacks do dono 12/10, item 4): o bloco de nome/e-mail do usuário
   * combinava `sm:flex` com `min-[1520px]:max-[1699px]:hidden` no MESMO elemento -- o
   * Tailwind gera a regra do intervalo ANTES da `sm:flex` no CSS final, e quem vem depois
   * vence a cascata, então o bloco ficava visível (reservando ~224px) exatamente na faixa em
   * que devia estar escondido, e isso empurrava a navegação para a sobreposição. jsdom não
   * aplica `@media`, então a prova aqui é de regressão textual: as duas variantes não podem
   * voltar a competir pelo mesmo `display` -- cada uma só liga o `flex`, nunca desliga o que
   * a outra ligou.
   */
  it("o bloco de nome/e-mail do usuário não depende da ordem de cascata do Tailwind para se esconder", async () => {
    renderAppBar();
    await screen.findByRole("link", { name: "Meu Dia" });
    const bloco = screen.getByText("ana.souza@empresa.com").closest("div");
    expect(bloco?.className).not.toContain("sm:flex");
    expect(bloco?.className).toContain("sm:max-[1519px]:flex");
    expect(bloco?.className).toContain("min-[1700px]:flex");
  });

  it("Esc fecha a gaveta e devolve o foco ao botão Abrir menu", async () => {
    const user = userEvent.setup();
    renderAppBar();
    const botaoAbrir = await screen.findByRole("button", { name: "Abrir menu" });
    await user.click(botaoAbrir);
    await screen.findByRole("dialog", { name: "Menu" });

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Menu" })).not.toBeInTheDocument();
    });
    // Defeito medido pelo master no navegador, 12/10: o botão não é um `Dialog.Trigger` do
    // Radix (mora noutro componente), então sem `onCloseAutoFocus` (`NavDrawer.tsx`) o foco
    // ficava solto depois do Esc.
    expect(botaoAbrir).toHaveFocus();
  });

  /**
   * CRM-F (G-01/G-02) — o que cada perfil VÊ no menu. Falha na base (o item "Administração" e
   * "Sem dono" apareciam para todos) e passa com a guarda por capacidade.
   */
  describe("menu por perfil (CRM-F)", () => {
    const membro = (extra: Partial<ShellUser>): ShellUser => ({
      ...USUARIO_ADMIN,
      id: "user-2",
      role: "member",
      ...extra,
    });

    it("Visualizador e Executivo não veem o item Administração", async () => {
      for (const usuario of [
        membro({ profileSlug: "visualizador", capabilities: ["reports.view"] }),
        membro({ profileSlug: "executivo-comercial", capabilities: ["business.write"] }),
      ]) {
        const { unmount } = renderAppBar(usuario);
        await screen.findByRole("link", { name: "Meu Dia" });
        expect(screen.queryByRole("link", { name: "Administração" })).toBeNull();
        unmount();
      }
    });

    it("Gestor com ai.governance vê Administração, que abre a primeira página de IA", async () => {
      renderAppBar(membro({ profileSlug: "gestor-comercial", capabilities: ["ai.governance"] }));
      const link = await screen.findByRole("link", { name: "Administração" });
      expect(link.getAttribute("href")).toBe("/app/admin/ai/skills");
    });

    it("org_admin vê Administração, que abre a Saúde do Sistema", async () => {
      renderAppBar();
      const link = await screen.findByRole("link", { name: "Administração" });
      expect(link.getAttribute("href")).toBe("/app/admin/system-health");
    });
  });
});

/** CRM-FINAL1 D2: o menu "Criar" da barra é escrita — o Visualizador não o vê. */
describe("AppBar — menu Criar (CRM-FINAL1 D2)", () => {
  it("some para quem não tem business.write e aparece para quem tem", async () => {
    const { unmount } = renderAppBar({
      ...USUARIO_ADMIN,
      role: "member",
      capabilities: ["reports.view"],
    });
    await screen.findByLabelText("Buscar ou executar um comando");
    expect(screen.queryByRole("button", { name: "Criar" })).toBeNull();
    unmount();
    renderAppBar({ ...USUARIO_ADMIN, role: "member", capabilities: ["business.write"] });
    expect(await screen.findByRole("button", { name: "Criar" })).toBeTruthy();
  });
});

/** CRM-VIDEO5 D10a: dispensar aviso pelo sino, para todo perfil (inclusive o Administrador). */
describe("AppBar — marcar avisos como lidos (CRM-VIDEO5 D10a)", () => {
  const aviso = (id: string, title: string) => ({
    id,
    kind: "sla",
    title,
    body: null,
    route: "/app/today",
    sourceTable: null,
    sourceId: null,
    readAt: null,
    createdAt: new Date().toISOString(),
  });

  it("marca um aviso e depois todos como lidos, como Administrador", async () => {
    avisos.listNotifications.mockResolvedValue([
      aviso("a1", "Aviso um"),
      aviso("a2", "Aviso dois"),
    ]);
    renderAppBar(USUARIO_ADMIN);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notificações — 2 não lida/ }));

    await user.click(await screen.findByRole("menuitem", { name: "Marcar como lido: Aviso um" }));
    expect(avisos.markNotificationRead).toHaveBeenCalledWith("a1");
    expect(avisos.markNotificationRead).not.toHaveBeenCalledWith("a2");
    // o menu continua aberto e o aviso lido perde o botão
    expect(screen.queryByRole("menuitem", { name: "Marcar como lido: Aviso um" })).toBeNull();

    await user.click(await screen.findByRole("menuitem", { name: "Marcar todos como lidos" }));
    expect(avisos.markAllNotificationsRead).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole("menuitem", { name: /Marcar como lido/ })).toBeNull(),
    );
    expect(screen.queryByRole("menuitem", { name: "Marcar todos como lidos" })).toBeNull();
  });
});

/** CMPCP item 3: aceite do cliente — "Marcar como ganha" abre a oportunidade pedindo o ganho. */
describe("AppBar — aviso de aceite da proposta (CMPCP item 3)", () => {
  const aceite = {
    id: "ac1",
    kind: "presales_demand",
    title: "O cliente aceitou a proposta de Opp X",
    body: null,
    route: "/app/opportunities/opp-9?ganhar=1",
    sourceTable: "presales_demands",
    sourceId: "d1",
    readAt: null,
    createdAt: new Date().toISOString(),
  };

  it("quem escreve vê 'Marcar como ganha' e o clique abre a oportunidade (sem ganhar sozinho)", async () => {
    avisos.listNotifications.mockResolvedValue([aceite]);
    renderAppBar({ ...USUARIO_ADMIN, role: "member", capabilities: ["business.write"] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notificações — 1 não lida/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Marcar como ganha/ }));
    expect(await screen.findByTestId("destino-oportunidade")).toBeInTheDocument();
    // HML87: a ação só navega; o aviso fica NÃO lido (o servidor marca quando o ganho acontece)
    expect(avisos.markNotificationRead).not.toHaveBeenCalledWith("ac1");
  });

  it("por teclado: setas chegam ao item e Enter abre a oportunidade com ?ganhar=1", async () => {
    avisos.listNotifications.mockResolvedValue([aceite]);
    renderAppBar({ ...USUARIO_ADMIN, role: "member", capabilities: ["business.write"] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notificações — 1 não lida/ }));
    const ganha = await screen.findByRole("menuitem", { name: /Marcar como ganha/ });
    for (let i = 0; i < 6 && document.activeElement !== ganha; i += 1) {
      await user.keyboard("{ArrowDown}");
    }
    expect(ganha).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByTestId("destino-oportunidade")).toBeInTheDocument();
    expect(buscaRecebida.todas.map((s) => String(s.ganhar))).toContain("1");
  });

  it("quem só lê não vê a ação, e outros avisos nunca a mostram", async () => {
    avisos.listNotifications.mockResolvedValue([
      aceite,
      { ...aceite, id: "ac2", route: "/app/opportunities/opp-9" },
    ]);
    renderAppBar({ ...USUARIO_ADMIN, role: "member", capabilities: ["reports.view"] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notificações — 2 não lida/ }));
    await screen.findByText(aceite.title, { selector: "span" }).catch(() => undefined);
    expect(screen.queryByRole("menuitem", { name: /Marcar como ganha/ })).toBeNull();
  });

  it("para quem escreve, só o aviso com ?ganhar=1 traz a ação", async () => {
    avisos.listNotifications.mockResolvedValue([
      { ...aceite, id: "ac3", route: "/app/opportunities/opp-9" },
    ]);
    renderAppBar({ ...USUARIO_ADMIN, role: "member", capabilities: ["business.write"] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notificações — 1 não lida/ }));
    await screen.findByRole("menuitem", { name: /Marcar como lido/ });
    expect(screen.queryByRole("menuitem", { name: /Marcar como ganha/ })).toBeNull();
  });
});

describe("AppBar — Ajuda desta tela", () => {
  it("o menu da pessoa leva ao manual, em outra aba", async () => {
    const user = userEvent.setup();
    renderAppBar();

    await user.click(await screen.findByRole("button", { name: "Menu do usuário" }));

    const item = await screen.findByRole("menuitem", { name: "Ajuda desta tela" });
    expect(item).toHaveAttribute("href", "/manuais/manual-usuario.html");
    expect(item).toHaveAttribute("target", "_blank");
  });
});
