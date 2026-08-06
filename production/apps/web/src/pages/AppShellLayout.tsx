import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Button } from "design-system";
import { signOut } from "../auth/oidc.js";

const NAV_ITEMS = [
  { label: "Visão geral", path: "/app", activeMatch: "/app" },
  { label: "Meu Dia", path: "/app/today", activeMatch: "/app/today" },
  { label: "Empresas", path: "/app/companies", activeMatch: "/app/companies" },
  { label: "Pessoas", path: "/app/people", activeMatch: "/app/people" },
  { label: "Oportunidades", path: "/app/opportunities", activeMatch: "/app/opportunities" },
  { label: "Produtos", path: "/app/products", activeMatch: "/app/products" },
  { label: "Leads", path: "/app/leads", activeMatch: "/app/leads" },
  { label: "Tarefas", path: "/app/tasks", activeMatch: "/app/tasks" },
  { label: "Comunicações", path: "/app/communications", activeMatch: "/app/communications" },
  { label: "Reuniões", path: "/app/meetings", activeMatch: "/app/meetings" },
  { label: "Aprovações", path: "/app/approvals", activeMatch: "/app/approvals" },
  { label: "Relatórios", path: "/app/reports", activeMatch: "/app/reports" },
  // "Administração" leva a /app/admin/users, mas fica ativo em QUALQUER sub-rota de
  // /app/admin (Organização, Equipes, IA, Auditoria, …) — activeMatch separado do path do link.
  { label: "Administração", path: "/app/admin/users", activeMatch: "/app/admin" },
];

/**
 * Chrome persistente do App Shell (Fase 1, doc 10 §3): antes só existia `AppShellPage`
 * sozinho (Fase 0, sem navegação — App Shell "vazio mas real"). Esta fase introduz a
 * primeira navegação interna real (Administração), então o shell precisa de um `<Outlet/>`
 * — mesmo padrão de `SetupLayout`. Evolução mínima: nav de topo, não a sidebar completa do
 * protótipo (`shell/nav.ts`, ainda não portada) — nenhuma outra seção do App Shell além de
 * Administração existia de verdade até aqui (doc 10 §2 item 9). Fase 2 acrescenta
 * Empresas/Pessoas (primeiro dado de negócio real) — as demais seções do protótipo seguem
 * de fora até seus módulos donos existirem.
 */
export function AppShellLayout() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="flex items-center justify-between gap-4 border-b border-border bg-surface px-6 py-3">
        <span className="flex-shrink-0 font-sans text-[15px] font-semibold text-text">CMCRM</span>
        {/* Fase 14 (doc 10 §3): achado real de responsividade — 13 itens numa `<nav>` sem
            wrap/scroll próprio estouravam a largura do documento inteiro em 390px (achado do
            e2e `navigation-and-responsiveness.spec.ts`). `min-w-0` deixa a nav encolher dentro
            do header flex; `overflow-x-auto`/`whitespace-nowrap` fazem ela rolar por conta
            própria em vez de empurrar a página — mesmo padrão já usado pelo sub-nav mobile de
            `AdminLayout`. */}
        <nav className="flex min-w-0 flex-1 items-center gap-4 overflow-x-auto whitespace-nowrap">
          {NAV_ITEMS.map((item) => {
            // "Visão geral" (/app) só fica ativo na raiz exata — as demais entradas usam
            // startsWith(activeMatch) para cobrir telas de detalhe/sub-rotas (ex.
            // /app/companies/:id, ou qualquer /app/admin/* sob "Administração").
            const isActive = item.activeMatch === "/app" ? pathname === "/app" : pathname.startsWith(item.activeMatch);
            return (
              <a
                key={item.path}
                href={item.path}
                aria-current={isActive ? "page" : undefined}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  void navigate({ to: item.path });
                }}
                className={isActive ? "font-sans text-[13px] font-semibold text-text" : "font-sans text-[13px] text-text-soft hover:text-text"}
              >
                {item.label}
              </a>
            );
          })}
        </nav>
        <div className="flex-shrink-0">
          <Button type="button" variant="secondary" onClick={() => void signOut()}>
            Sair
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}
