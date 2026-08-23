import { useEffect, useMemo, useState } from "react";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { CommandMenu } from "../shell/CommandMenu.js";
import { CopilotWidget } from "../shell/CopilotWidget.js";
import { JobsFooter } from "../shell/JobsFooter.js";
import { ALL_NAV_ITEMS } from "../shell/nav.js";
import { ShellNotices } from "../shell/ShellNotices.js";
import { Sidebar } from "../shell/Sidebar.js";
import { Topbar } from "../shell/Topbar.js";
import {
  applyTheme,
  getStoredTheme,
  getSystemTheme,
  setTheme,
  type Theme,
} from "../shell/theme.js";
import { useShellData } from "../shell/useSession.js";

/**
 * Chrome persistente do App Shell — Fase 0 do plano de fidelidade de interface
 * (`docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`): substitui a barra de navegação de
 * topo simplificada (13 itens numa `<nav>`, Fase 14 do Gate F) pelo shell real portado de
 * `prototype/apps/web/src/shell/AppShell.tsx` — sidebar com grupos/contadores reais,
 * topbar com busca/tema, e `CommandMenu` (⌘K/Ctrl+K).
 *
 * `pageTitle`: produção não tem `ALL_SHELL_ROUTES` com título por rota como o protótipo —
 * deriva do item de `nav.ts` cujo `path` bate com o pathname atual (ou o prefixo mais
 * longo que bate), com fallback para o nome da organização e depois "CMCRM".
 *
 * Guards de autenticação/autorização vivem em `beforeLoad` das rotas
 * (`routes/app/shell.tsx`), não aqui — este componente só compõe o layout e os dados de
 * sessão já garantidos por esses guards.
 */
export function AppShellLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { organization, user, navCounts, whatsappConfigured, presalesConfigured } = useShellData();

  const [collapsed, setCollapsed] = useState(false);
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

  const pageTitle = useMemo(() => {
    // "/app/my-account" (Fase 12) é item do menu do usuário, não da sidebar — deliberadamente
    // fora de `ALL_NAV_ITEMS`/`nav.ts` (não é um destino de navegação principal).
    if (pathname === "/app/my-account") return "Minha conta";
    const matches = ALL_NAV_ITEMS.filter(
      (item) => pathname === item.path || pathname.startsWith(`${item.path}/`),
    );
    if (matches.length === 0) return organization?.name ?? "CMCRM";
    const longest = matches.reduce((best, item) =>
      item.path.length > best.path.length ? item : best,
    );
    return longest.label;
  }, [pathname, organization]);

  function toggleTheme() {
    const next: Theme = theme === "light" ? "dark" : "light";
    setThemeState(next);
    setTheme(next);
    applyTheme(next);
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-neutral-50">
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((current) => !current)}
        organization={organization}
        user={user}
        navCounts={navCounts}
        whatsappConfigured={whatsappConfigured}
        presalesConfigured={presalesConfigured}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          pageTitle={pageTitle}
          onOpenSearch={() => setSearchOpen(true)}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenCopilot={() => setCopilotOpen(true)}
          copilotOpen={copilotOpen}
          copilotPending={copilotPending}
        />
        {/*
          Fase 2 de fleet-manager:docs/cdc/14, item 4 — aviso do CMSaaS. Entre a topbar e o
          conteudo, fora do <main> que rola: um aviso de manutencao ou de bloqueio precisa estar
          visivel ao chegar na tela, nao esperando alguem rolar de volta ao topo.
        */}
        <ShellNotices />
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
        <JobsFooter />
      </div>
      <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} />
      <CopilotWidget
        user={user}
        open={copilotOpen}
        onOpenChange={setCopilotOpen}
        onPendingChange={setCopilotPending}
      />
    </div>
  );
}
