import { Outlet, useNavigate } from "@tanstack/react-router";
import { Button } from "design-system";
import { signOut } from "../auth/oidc.js";

const NAV_ITEMS = [
  { label: "Visão geral", path: "/app" },
  { label: "Meu Dia", path: "/app/today" },
  { label: "Empresas", path: "/app/companies" },
  { label: "Pessoas", path: "/app/people" },
  { label: "Oportunidades", path: "/app/opportunities" },
  { label: "Produtos", path: "/app/products" },
  { label: "Leads", path: "/app/leads" },
  { label: "Tarefas", path: "/app/tasks" },
  { label: "Comunicações", path: "/app/communications" },
  { label: "Reuniões", path: "/app/meetings" },
  { label: "Aprovações", path: "/app/approvals" },
  { label: "Relatórios", path: "/app/reports" },
  { label: "Administração", path: "/app/admin/users" },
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
  return (
    <div className="flex min-h-screen flex-col bg-neutral-50">
      <header className="flex items-center justify-between border-b border-border bg-surface px-6 py-3">
        <nav className="flex items-center gap-4">
          <span className="font-sans text-[15px] font-semibold text-text">CMCRM</span>
          {NAV_ITEMS.map((item) => (
            <a
              key={item.path}
              href={item.path}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                void navigate({ to: item.path });
              }}
              className="font-sans text-[13px] text-text-soft hover:text-text"
            >
              {item.label}
            </a>
          ))}
        </nav>
        <Button type="button" variant="secondary" onClick={() => void signOut()}>
          Sair
        </Button>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}
