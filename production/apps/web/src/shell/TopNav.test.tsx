import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { TopNav } from "./TopNav.js";
import type { NavCounts } from "./useSession.js";

const NAV_COUNTS_ZERADO: NavCounts = { communications: 0, approvals: 0, leads: 0, messages: 0 };

/**
 * jsdom não implementa `ResizeObserver` — o Radix usa esse hook dentro de
 * `NavigationMenu.Viewport` (TopNav.tsx, correção do Defeito 1) para medir o tamanho do
 * painel aberto. Sem um stub, abrir qualquer grupo lança "ResizeObserver is not defined" e
 * derruba o teste. Mesmo padrão de `FunnelChart.test.tsx`: um stub mínimo, só para o ambiente
 * de teste não quebrar — não mede nada de verdade, e não precisa: os 9 testes de comportamento
 * não dependem de medida real, só de o painel montar no DOM.
 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;

/**
 * Mesma topologia mínima de `router.errorBoundary.test.tsx`: uma rota-raiz que renderiza o
 * componente sob teste e rotas filhas só para o router aceitar o `initialEntries` pedido —
 * `TopNav` lê a localização por `useRouterState`, não pelo conteúdo das rotas filhas.
 */
function buildTestRouter(initialPath: string, navCounts: NavCounts, presalesConfigured: boolean) {
  function Chrome() {
    return <TopNav navCounts={navCounts} presalesConfigured={presalesConfigured} />;
  }
  const rootRoute = createRootRoute({ component: Chrome });
  const todayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/today",
    component: () => null,
  });
  const reportsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/reports",
    // Mesmo `validateSearch` de `routes/app/reports/index.tsx`: sem ele o router descarta a
    // query e `?tab=qualidade-dados` nunca chegaria ao `useRouterState` de `TopNav`.
    validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
      tab: typeof search.tab === "string" ? search.tab : undefined,
    }),
    component: () => null,
  });
  const routeTree = rootRoute.addChildren([todayRoute, reportsRoute]);

  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });
}

function renderTopNav(
  initialPath: string,
  options: { navCounts?: NavCounts; presalesConfigured?: boolean } = {},
) {
  const router = buildTestRouter(
    initialPath,
    options.navCounts ?? NAV_COUNTS_ZERADO,
    options.presalesConfigured ?? false,
  );
  return render(<RouterProvider router={router} />);
}

/**
 * `fireEvent.click`, não `userEvent.click`, para abrir os menus suspensos: o `NavigationMenu`
 * do Radix trata hover e clique como o MESMO gesto de abrir/fechar (ver `onPointerMove` e
 * `onClick` de `NavigationMenuTrigger` no pacote) — o `userEvent.click` real simula o ponteiro
 * PASSANDO pelo gatilho antes de clicar, o que abre o menu no hover e o clique seguinte fecha
 * de novo (mede como "toggle duplo"). `fireEvent.click` dispara só o evento de clique, sem essa
 * coreografia de ponteiro, e é o mesmo handler que um clique real do mouse aciona.
 */
function abrirGrupo(nomeDoGrupo: string) {
  fireEvent.click(screen.getByRole("button", { name: nomeDoGrupo }));
}

/**
 * Antes um teste único abria os 4 grupos em sequência (medido pelo coordenador, 29/09: passava
 * isolado em ~2,8s mas estourava o timeout de 5s quando `src/shell` inteiro roda junto — CI é
 * mais lento que o dev local). Dividido em 4 casos, um por grupo, mesma cobertura de rótulos,
 * um quarto do trabalho por teste — sem tocar no timeout global.
 */
const ITENS_POR_GRUPO: Record<string, string[]> = {
  Trabalho: ["Tarefas", "Reuniões", "Aprovações"],
  Relacionamentos: ["Grupos econômicos", "Empresas", "Pessoas"],
  Vendas: ["Leads", "Oportunidades", "Sem dono", "Pipeline", "Produtos"],
  Inteligência: ["Relatórios", "Pipeline em risco", "Qualidade dos dados", "Análise de IA"],
};

describe("TopNav", () => {
  it.each(Object.entries(ITENS_POR_GRUPO))(
    "o grupo '%s' abre e mostra os itens esperados",
    async (grupo, rotulos) => {
      renderTopNav("/app/today");
      await screen.findByRole("link", { name: "Meu Dia" });

      abrirGrupo(grupo);
      for (const rotulo of rotulos) {
        expect(await screen.findByRole("link", { name: rotulo })).toBeInTheDocument();
      }
    },
  );

  it("links diretos (NAV_TOP) e Administração ficam no DOM sem precisar abrir menu", async () => {
    renderTopNav("/app/today");

    expect(await screen.findByRole("link", { name: "Meu Dia" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Calendário" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "E-mail" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Administração" })).toBeInTheDocument();
  });

  /**
   * Correção do coordenador (medição ao vivo, 28/09): "Administração" também tem um gate de
   * `canManageTeam` na organização de dev. Não reproduzi esse gate em `TopNav` porque
   * `Sidebar.tsx` (a especificação viva desta tarefa) renderiza `NAV_ADMIN` SEM checar
   * `requiresManageTeam` — comentário explícito acima do `<NavLink item={NAV_ADMIN}>`: "fica
   * visível para qualquer membro autenticado... diferente do protótipo, que usa
   * `session.permissions.canManageTeam`, mock inexistente em produção" — e `useSession.ts`
   * confirma que `ShellData`/`SidebarProps` não carregam `canManageTeam` em lugar nenhum hoje.
   * Gatear aqui seria inventar uma permissão sem fonte de dado real e um comportamento que a
   * Sidebar atual não tem — na prática esconderia Administração de todo mundo assim que B2
   * ligasse este componente (nenhum chamador tem o valor para passar). Fica como LACUNA
   * devolvida ao contrato, não como suposição: só testo aqui o que o código hoje garante.
   */
  it("Administração aparece com presalesConfigured desligado (sem gate de canManageTeam nesta peça)", async () => {
    renderTopNav("/app/today", { presalesConfigured: false });
    expect(await screen.findByRole("link", { name: "Administração" })).toBeInTheDocument();
  });

  it("Administração continua aparecendo com presalesConfigured ligado", async () => {
    renderTopNav("/app/today", { presalesConfigured: true });
    expect(await screen.findByRole("link", { name: "Administração" })).toBeInTheDocument();
  });

  it("sem a integração Pre-Sales, Mensagens e Propostas não aparecem", async () => {
    renderTopNav("/app/today", { presalesConfigured: false });
    await screen.findByRole("link", { name: "Meu Dia" });
    expect(screen.queryByRole("link", { name: "Mensagens" })).not.toBeInTheDocument();
    abrirGrupo("Vendas");
    expect(await screen.findByRole("link", { name: "Oportunidades" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Propostas" })).not.toBeInTheDocument();
  });

  it("ligando a integração Pre-Sales, Mensagens e Propostas aparecem", async () => {
    renderTopNav("/app/today", { presalesConfigured: true });
    expect(await screen.findByRole("link", { name: "Mensagens" })).toBeInTheDocument();
    abrirGrupo("Vendas");
    expect(await screen.findByRole("link", { name: "Propostas" })).toBeInTheDocument();
  });

  it("um contador de navCounts aparece junto do item que o usa", async () => {
    renderTopNav("/app/today", {
      navCounts: { ...NAV_COUNTS_ZERADO, communications: 7 },
    });

    const link = await screen.findByRole("link", { name: /E-mail/ });
    expect(link).toHaveTextContent("7");
  });

  it("em /app/reports?tab=qualidade-dados o item ativo é 'Qualidade dos dados', não 'Relatórios'", async () => {
    renderTopNav("/app/reports?tab=qualidade-dados");
    await screen.findByRole("link", { name: "Meu Dia" });

    abrirGrupo("Inteligência");

    const qualidadeDosDados = await screen.findByRole("link", { name: "Qualidade dos dados" });
    const relatorios = screen.getByRole("link", { name: "Relatórios" });

    expect(qualidadeDosDados).toHaveAttribute("data-active");
    expect(relatorios).not.toHaveAttribute("data-active");
  });

  it("Esc fecha o menu suspenso aberto", async () => {
    const user = userEvent.setup();
    renderTopNav("/app/today");
    await screen.findByRole("link", { name: "Meu Dia" });

    abrirGrupo("Trabalho");
    expect(await screen.findByRole("link", { name: "Tarefas" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("link", { name: "Tarefas" })).not.toBeInTheDocument();
  });

  /**
   * Regressão do Defeito 1 (medido no navegador, 1850px, 29/09): o painel do submenu estava
   * dentro do MESMO invólucro com `overflow-x-auto` da barra, e `overflow-x:auto` recorta nos
   * dois eixos (CSS Overflow §3) — o painel virava uma listra de ~10px. jsdom não calcula
   * layout, então não dá para MEDIR se o painel ficou visível ou cortado aqui; mas dá para
   * provar a causa estrutural da correção: o painel não pode ser descendente do elemento que
   * rola. Se essa relação de ancestralidade voltar, a regressão volta junto, mesmo que este
   * teste continue verde por outro motivo — por isso ele mira exatamente o seletor `.overflow-
   * x-auto`, não um proxy indireto.
   */
  it("o painel do submenu não é descendente do invólucro que rola (regressão do Defeito 1)", async () => {
    renderTopNav("/app/today");
    await screen.findByRole("link", { name: "Meu Dia" });

    abrirGrupo("Trabalho");
    const itemDoPainel = await screen.findByRole("link", { name: "Tarefas" });

    expect(itemDoPainel.closest(".overflow-x-auto")).toBeNull();
  });

  /**
   * Defeito de acessibilidade (revisão independente, WCAG 2.4.7): os 4 gatilhos de menu tinham
   * `outline-none` sem nenhum substituto — quem navega por Tab não via onde estava.
   *
   * A primeira versão deste teste conferia a PRESENÇA de `focus-visible:outline-*` no
   * `className` — e passou verde com o defeito ainda vivo: o dono mediu no navegador
   * (`getComputedStyle` após Tab real) e achou `outline-style: none`, porque aquela classe
   * disputava a MESMA camada de utilitários com `outline-none` e perdia. jsdom não calcula
   * estilo em cascata (não dá para medir o contorno renderizado de verdade, nem reproduzir essa
   * disputa de camada aqui), então este teste NÃO afirma que o foco aparece — só prova o fato
   * estrutural que basta para o defeito não voltar: nenhum utilitário `outline-none` sobrando
   * no gatilho, para o reset global de `styles.css` (`:focus-visible { outline: 2px solid
   * var(--accent) }`) valer sem concorrência. A prova de que o contorno realmente aparece é do
   * dono, no navegador.
   */
  it.each(Object.keys(ITENS_POR_GRUPO))(
    "o gatilho do grupo '%s' não tem outline-none disputando com o reset global de foco",
    async (grupo) => {
      renderTopNav("/app/today");
      await screen.findByRole("link", { name: "Meu Dia" });

      const gatilho = screen.getByRole("button", { name: grupo });

      expect(gatilho.className.split(/\s+/)).not.toContain("outline-none");
    },
  );
});
