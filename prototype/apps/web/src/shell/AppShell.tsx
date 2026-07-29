import { useEffect, useMemo, useState } from "react";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { ALL_SHELL_ROUTES } from "../routes/config";
import { CommandMenu } from "./CommandMenu";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { applyTheme, getStoredTheme, getSystemTheme, setTheme, type Theme } from "./theme";
import { AppToastProvider } from "./ToastContext";
import { useShellData } from "./useSession";

const TITLE_BY_PATH = new Map(ALL_SHELL_ROUTES.map((route) => [route.path, route.title]));

/**
 * App Shell (Fase 4): sidebar + topbar + outlet das ~48 rotas em stub. Guards
 * de autenticação e de permissão de administração vivem em `beforeLoad` das
 * rotas (`routes/app/shell.tsx`), não aqui — este componente só compõe o
 * layout e os dados de sessão já garantidos por esses guards.
 */
export function AppShellLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { organization, session, currentUser, navCounts } = useShellData();

  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>(() => getStoredTheme() ?? getSystemTheme());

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

  const pageTitle = useMemo(
    () => TITLE_BY_PATH.get(pathname) ?? organization?.displayName ?? "CMCRM",
    [pathname, organization],
  );

  function toggleTheme() {
    const next: Theme = theme === "light" ? "dark" : "light";
    setThemeState(next);
    setTheme(next);
    applyTheme(next);
  }

  return (
    <AppToastProvider>
      <div className="flex h-screen w-full overflow-hidden bg-neutral-50">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((current) => !current)}
          organization={organization}
          session={session}
          currentUser={currentUser}
          navCounts={navCounts}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar pageTitle={pageTitle} onOpenSearch={() => setSearchOpen(true)} theme={theme} onToggleTheme={toggleTheme} />
          <main className="flex-1 overflow-y-auto">
            <Outlet />
          </main>
        </div>
        <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} />
      </div>
    </AppToastProvider>
  );
}
