import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";

export type AdminSection = "organizacao" | "usuarios" | "equipes" | "pipelines" | "integracoes";

interface AdminNavItem {
  section: AdminSection;
  label: string;
  path: string;
}

/*
 * Grupos do wireframe (`design/administracao-setup-v1.html`, `admin-nav`):
 * "Organização" (Dados e branding, Usuários e equipes, Pipelines e etapas) e
 * "Integrações" (Todas as integrações). Os grupos "Inteligência Artificial"
 * e "Governança" existem no wireframe mas ficam para as Fases 12/13 — não
 * aparecem aqui ainda, mesmo já tendo rota-stub própria em `ADMIN_ROUTES`
 * (item da Fase 11: sidebar só lista o que esta fase implementa de fato).
 */
const NAV_ITEMS: AdminNavItem[] = [
  { section: "organizacao", label: "Dados e branding", path: "/app/admin/organization" },
  { section: "usuarios", label: "Usuários e equipes", path: "/app/admin/users" },
  { section: "pipelines", label: "Pipelines e etapas", path: "/app/admin/pipelines" },
];

const INTEGRATIONS_ITEM: AdminNavItem = { section: "integracoes", label: "Todas as integrações", path: "/app/admin/integrations" };

export interface AdminLayoutProps {
  active: AdminSection;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * Sidebar contextual da Administração (Fase 11, doc 05 §9.7/§13, wireframe
 * `administracao-setup-v1.html`). Decisão local: em vez de substituir o App
 * Shell inteiro (como o wireframe isolado faz), esta sub-sidebar vive
 * dentro da área de conteúdo do App Shell real — o item "Administração" da
 * sidebar principal (`shell/nav.ts`, `NAV_ADMIN`) continua sendo o ponto de
 * entrada, e esta camada organiza a navegação interna entre as 4 seções
 * desta fase. `/app/admin/teams` reaproveita esta mesma sidebar com
 * `active="equipes"` (sem item de nav próprio — é uma aba da mesma tela de
 * Usuários, não uma seção irmã no wireframe).
 */
export function AdminLayout({ active, title, description, actions, children }: AdminLayoutProps) {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-full">
      <aside className="w-[220px] flex-shrink-0 border-r border-border bg-surface px-2 py-4">
        <div className="mb-3 flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Organização</span>
          {NAV_ITEMS.map((item) => (
            <AdminNavLink key={item.section} item={item} active={active === item.section} onNavigate={() => navigate({ to: item.path })} />
          ))}
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Integrações</span>
          <AdminNavLink item={INTEGRATIONS_ITEM} active={active === "integracoes"} onNavigate={() => navigate({ to: INTEGRATIONS_ITEM.path })} />
        </div>
      </aside>
      <div className="mx-auto flex min-w-0 flex-1 flex-col gap-3.5 px-6 py-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-sans text-xl font-semibold text-text">{title}</h1>
            {description ? <p className="font-sans text-xs text-text-muted">{description}</p> : null}
          </div>
          {actions}
        </div>
        {children}
      </div>
    </div>
  );
}

function AdminNavLink({ item, active, onNavigate }: { item: AdminNavItem; active: boolean; onNavigate: () => void }) {
  return (
    <a
      href={item.path}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
      className="flex h-8 items-center rounded-md px-2.5 font-sans text-[13px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {item.label}
    </a>
  );
}
