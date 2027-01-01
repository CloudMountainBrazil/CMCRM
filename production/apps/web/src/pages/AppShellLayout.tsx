import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { AppBar } from "../shell/AppBar.js";
import { CommandMenu } from "../shell/CommandMenu.js";
import { CopilotWidget } from "../shell/CopilotWidget.js";
import { JobsFooter } from "../shell/JobsFooter.js";
import { PageChromeProvider, usePageChromeValue } from "../shell/PageChromeContext.js";
import { ReportProblemButton } from "../shell/ReportProblemButton.js";
import { ALL_NAV_ITEMS } from "../shell/nav.js";
import { ShellNotices } from "../shell/ShellNotices.js";
import {
  applyTheme,
  getStoredTheme,
  getSystemTheme,
  setTheme,
  type Theme,
} from "../shell/theme.js";
import { useShellData } from "../shell/useSession.js";
import { ShellDataContext } from "../shell/ShellDataContext.js";
import { definirUsuarioDaSessao } from "../shared/permissao.js";
import { usuarioDaSessao } from "../auth/sessao.js";
import { ChaveNoBloqueio } from "../shell/ChaveNoBloqueio.js";
import { EmptyState } from "../shell/ui.js";
import { TEXTO_DO_BLOQUEIO, TITULO_ACESSO_SUSPENSO, useModoDeBloqueio } from "../shared/licenca.js";

/**
 * Chrome persistente do App Shell — Fase 0 do plano de fidelidade de interface
 * (`docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`): substituiu a barra de navegação de
 * topo simplificada (13 itens numa `<nav>`, Fase 14 do Gate F) pelo shell real portado de
 * `a tela navegável de validação do Gate E/src/shell/AppShell.tsx` — sidebar com grupos/contadores reais,
 * topbar com busca/tema, e `CommandMenu` (⌘K/Ctrl+K).
 *
 * Tarefa B2 (plano de remoção da barra lateral): a `Sidebar` deu lugar ao `TopNav` (mesmos
 * dados de `nav.ts`, menu de topo do Radix em vez de coluna fixa de 216px) — largura de tela
 * que antes era barra lateral volta a ser conteúdo. O rodapé de usuário que morava na
 * `Sidebar` migrou para dentro da `Topbar`. `TopNav.tsx` e `Topbar.tsx` foram aposentados na
 * Fase 4 (etapa C1, 12/10/2026): quem faz esse papel hoje é o `AppBar` (menu + rodapé de
 * usuário), com a `NavDrawer` para a gaveta mobile — ver o cabeçalho de `AppBar.tsx`.
 *
 * `pageTitle` (`deriveNavPageTitle`, abaixo): produção não tem `ALL_SHELL_ROUTES` com título
 * por rota como o protótipo — deriva do item de `nav.ts` cujo `path` bate com o pathname atual
 * (ou o prefixo mais longo que bate). Sem correspondência direta, cai para o rótulo do item
 * PAI mais próximo no caminho (ex.: toda sub-rota de Administração cai em "Administração",
 * mesmo o item de nav apontando só para `/app/admin/organization`) e só na ausência dele para
 * "CMCRM" — NUNCA o nome da organização (defeito medido 11/10/2026: carga fria em
 * `/app/admin/users` e `/app/admin/system-health` mostrava o nome do tenant no `<h1>`). É só
 * fallback: `PageHeader` prefere o título que a própria tela publica via `usePageChrome`
 * (`PageChromeContext.tsx`) quando ela já migrou — ver `AdminUsersPage.tsx`.
 *
 * Guards de autenticação/autorização vivem em `beforeLoad` das rotas
 * (`routes/app/shell.tsx`), não aqui — este componente só compõe o layout e os dados de
 * sessão já garantidos por esses guards.
 */
/**
 * Cabeçalho da página (decisão do dono, 11/10/2026, terceira tentativa — ver o cabeçalho de
 * `AppBar.tsx`): *"Topbar deve ficar somente com menu. As informações de tabela ou kamban
 * devem ficar dentro da tela e não no topbar"*. Título e ações saem da `AppBar` e entram
 * aqui, dentro do `<main>` e acima do `<Outlet/>` — descendente do MESMO
 * `PageChromeProvider` instanciado abaixo, nunca um provider próprio: `usePageChromeValue`
 * assina o store existente com `useSyncExternalStore`, então só este componente re-renderiza
 * quando uma tela publica, o `<Outlet/>` ao lado não remonta.
 *
 * Padding horizontal igual ao de `PAGE_FRAME` (`px-4 lg:px-6`), para o título alinhar com o
 * conteúdo abaixo. Sem padding inferior: o `py-6`/`py-8` que `PAGE_FRAME` já aplica no topo
 * de cada página é o espaço entre este cabeçalho e o conteúdo — somar um `pb` aqui duplicaria
 * o vão. Sem subtítulo nem ações publicados, mostra só o título.
 *
 * Exportada (Fase 5, item c) só para o teste próprio da casca chegar nela sem montar as 25
 * rotas do AppShellLayout — continua instanciada UMA vez, aqui mesmo, dentro do mesmo
 * PageChromeProvider; exportar não muda onde ela vive.
 *
 * Subtítulo em linha própria (defeito medido no navegador, 1850px, 11/10/2026): título e
 * ações ficam juntos na primeira linha (o `<h1>` cresce com `flex-1` para empurrar as ações à
 * direita, sem `ml-auto`); o subtítulo desce para a linha de baixo, fora do `flex` que disputa
 * espaço com as ações. Antes, o subtítulo brigava pela mesma largura que as ações — `flex-
 * shrink-0` nelas jogava todo o aperto no bloco do título, truncando a frase bem antes do fim
 * (672px de 825px necessários em `/app/pipeline`). Na linha própria ele recebe a largura cheia
 * do cabeçalho, e só trunca se nem isso bastar.
 *
 * `hideHeader` (Fase 5 da casca, feedbacks do dono 12/10/2026): a Administração passou a
 * desenhar o próprio cartão de cabeçalho (cópia do PreSales, `AdminLayout.tsx`) — publicar
 * `hideHeader: true` apaga este `<h1>` do shell para não duplicar o título. Sem publicação, o
 * comportamento é idêntico ao de hoje para as demais rotas.
 *
 * CMCRM-049 (achado reaberto da F4, 390px): em `/app/opportunities` as ações (alternador
 * Tabela/Kanban + "+ Oportunidade") sozinhas já disputam a maior parte de 390px — mesmo com
 * `flex-1`/`truncate`, o `<h1>` "Oportunidades" sobrava sem espaço e virava "Oport…". `flex-col`
 * abaixo de `sm` tira título e ações da mesma linha (cada um com a largura cheia do cabeçalho);
 * de `sm` em diante volta ao layout de uma linha só, como antes.
 */
export function PageHeader({ pageTitle }: { pageTitle: string }) {
  const { title, subtitle, actions, hideHeader } = usePageChromeValue();
  if (hideHeader) return null;
  return (
    // flex-shrink-0: inerte fora de um ancestral flex-col (rota normal, hoje); em PageViewport
    // com fills=true o ancestral passa a ser flex-col e isto evita o cabecalho ser espremido.
    <div className="flex-shrink-0 px-4 pt-4 lg:px-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <h1 className="min-w-0 flex-1 truncate type-page-title text-text">{title ?? pageTitle}</h1>
        {actions ? (
          <div className="flex flex-shrink-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {subtitle ? (
        <p className="font-sans text-xs text-text-muted md:truncate">{subtitle}</p>
      ) : null}
    </div>
  );
}

/**
 * Primeiro segmento duplo do caminho ("app/admin" de "/app/admin/organization" ou
 * "/app/admin/users") — usado para achar o item de nav PAI de uma sub-rota sem item próprio.
 */
function pathSection(path: string): string {
  return path.split("/").filter(Boolean).slice(0, 2).join("/");
}

/**
 * Deriva o título de navegação a partir do caminho — exportada (mesmo motivo de `PageHeader`,
 * acima) só para o teste da casca alcançar a lógica sem montar as 25 rotas nem `useShellData`.
 */
export function deriveNavPageTitle(pathname: string): string {
  // "/app/my-account" (Fase 12) é item do menu do usuário, não da sidebar — deliberadamente
  // fora de `ALL_NAV_ITEMS`/`nav.ts` (não é um destino de navegação principal).
  if (pathname === "/app/my-account") return "Minha conta";
  const matches = ALL_NAV_ITEMS.filter(
    (item) => pathname === item.path || pathname.startsWith(`${item.path}/`),
  );
  if (matches.length > 0) {
    const longest = matches.reduce((best, item) =>
      item.path.length > best.path.length ? item : best,
    );
    return longest.label;
  }
  const section = pathSection(pathname);
  const parent = ALL_NAV_ITEMS.find((item) => pathSection(item.path) === section);
  return parent?.label ?? "CMCRM";
}

/**
 * Container do PageHeader + conteudo da rota, filho unico do <main> -- item 2 do plano de
 * fidelidade de interface (feedbacks do dono, 12/10/2026): o Calendario (fase seguinte) precisa
 * de uma pagina que ocupa a altura inteira sem rolagem; as outras 24 rotas continuam rolando
 * como hoje. Quem decide e a propria tela, publicando fills: true via usePageChrome
 * (PageChromeContext.tsx) -- sem nenhuma rota ligando isto ainda, o padrao (sem fills) e
 * bit a bit o de hoje: so este div rola, PageHeader e o conteudo em fluxo normal, um acima
 * do outro.
 *
 * Com fills: true, este div deixa de rolar e passa a ser flex-col (o PageHeader some da
 * disputa de espaco por ter flex-shrink-0, acima); o conteudo ganha um container proprio
 * min-h-0 flex-1 para a pagina poder usar h-full/flex-1 min-h-0 por dentro.
 *
 * Exportado pelo mesmo motivo de PageHeader, acima: o teste da casca chega aqui sem montar as
 * 25 rotas nem useShellData -- continua instanciado uma unica vez, dentro do <main>.
 */
export function PageViewport({ pageTitle, children }: { pageTitle: string; children: ReactNode }) {
  const { fills } = usePageChromeValue();
  return (
    <div
      data-testid="page-viewport"
      className={
        fills
          ? "relative flex min-h-0 flex-1 flex-col overflow-hidden"
          : "relative min-h-0 flex-1 overflow-y-auto"
      }
    >
      <PageHeader pageTitle={pageTitle} />
      {/*
        A forma da árvore NÃO muda com `fills`: só o className. Trocar `children` solto por um
        `<div>` quando a página publica `fills: true` remontava o `<Outlet/>` — e, com ele, a
        guarda de rota (`GuardaAdmin`), que ao remontar mostra o esqueleto, desmonta a página,
        volta o chrome ao vazio e remonta de novo: laço de `/session` (CRM-F2, HML54). Sem
        `fills` o div é `contents` (não gera caixa, o layout é o de sempre).
      */}
      <div
        data-testid={fills ? "page-viewport-content" : undefined}
        className={fills ? "flex min-h-0 flex-1 flex-col" : "contents"}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * QA F4 B-F4-005 — Bloqueio Total: o servidor devolve 403 "acesso suspenso" em toda rota, e cada
 * tela o lia como "sem permissão" ou, pior, como lista vazia ("Empresas 0 registros"). Em vez de
 * ensinar 40 telas, a casca troca o `<Outlet/>` por UM estado, com o motivo da faixa. Vale em
 * toda rota, inclusive a Subscrição, que também só receberia 403. O administrador tem aqui a
 * única gravação liberada, a da chave do CMSaaS.
 */
export function AcessoSuspenso() {
  return (
    <div className="p-6" data-testid="acesso-suspenso">
      <EmptyState title={TITULO_ACESSO_SUSPENSO} description={TEXTO_DO_BLOQUEIO.full_lockout} />
      {usuarioDaSessao()?.role === "org_admin" ? <ChaveNoBloqueio /> : null}
    </div>
  );
}

export function AppShellLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const bloqueioTotal = useModoDeBloqueio() === "full_lockout";
  const shell = useShellData();
  const { user, navCounts, presalesConfigured } = shell;
  // CRM-AUD2: a permissão da sessão alimenta todas as telas (`usePodeEscrever`) sem novo GET.
  useEffect(() => {
    definirUsuarioDaSessao(user);
  }, [user]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotPending, setCopilotPending] = useState(false);
  const [theme, setThemeState] = useState<Theme>(() => getStoredTheme() ?? getSystemTheme());

  // Aplica o tema resolvido (salvo ou do sistema) no `<html>` já na primeira renderização —
  // sem isso, o atributo `data-theme` só apareceria depois do primeiro toggle manual.
  useEffect(() => {
    applyTheme(theme);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const pageTitle = useMemo(() => deriveNavPageTitle(pathname), [pathname]);

  function toggleTheme() {
    const next: Theme = theme === "light" ? "dark" : "light";
    setThemeState(next);
    setTheme(next);
    applyTheme(next);
  }

  return (
    <PageChromeProvider>
      {/* A barra E as páginas leem o shell daqui: sem isto cada tela refazia as 7 chamadas. */}
      <ShellDataContext.Provider value={shell}>
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-neutral-50">
          {/*
          Tarefa 2 (barra única, decisão do dono 11/10): `AppBar` substituiu a dupla
          `<TopNav/><Topbar/>` NO MESMO PONTO da árvore — filho do `PageChromeProvider`,
          irmão do `<main><Outlet/></main>` abaixo. `TopNav.tsx`/`Topbar.tsx` foram apagados
          na Fase 4 (etapa C1, 12/10/2026); rollback hoje é pelo histórico do git, não
          trocando esta linha de volta.
        */}
          <AppBar
            navCounts={navCounts}
            presalesConfigured={presalesConfigured}
            onOpenSearch={() => setSearchOpen(true)}
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenCopilot={() => setCopilotOpen(true)}
            copilotOpen={copilotOpen}
            copilotPending={copilotPending}
            user={user}
          />
          {/*
          Fase 2 de fleet-manager:docs/cdc/14, item 4 — aviso do CMSaaS. Entre a topbar e o
          conteudo, fora do <main> que rola: um aviso de manutencao ou de bloqueio precisa estar
          visivel ao chegar na tela, nao esperando alguem rolar de volta ao topo.
        */}
          <ShellNotices />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <PageViewport pageTitle={pageTitle}>
              {bloqueioTotal ? <AcessoSuspenso /> : <Outlet />}
            </PageViewport>
          </main>
          {/* Tarefa B3: `user` é o mesmo já buscado acima por `useShellData()` — o rodapé não busca de novo. */}
          <JobsFooter
            user={user}
            comCmpcp={presalesConfigured}
            reportIssueSlot={<ReportProblemButton />}
          />
          <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} user={user} />
          <CopilotWidget
            user={user}
            open={copilotOpen}
            onOpenChange={setCopilotOpen}
            onPendingChange={setCopilotPending}
          />
        </div>
      </ShellDataContext.Provider>
    </PageChromeProvider>
  );
}
