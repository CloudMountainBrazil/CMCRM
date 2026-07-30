import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";

export type AdminSection = "organizacao" | "usuarios" | "equipes" | "pipelines" | "integracoes" | "ia-visao" | "agentes";

interface AdminNavItem {
  section: AdminSection;
  label: string;
  path: string;
}

/*
 * Grupos do wireframe (`design/administracao-setup-v1.html`, `admin-nav`):
 * "Organização" (Dados e branding, Usuários e equipes, Pipelines e etapas) e
 * "Integrações" (Todas as integrações). Grupo "Governança" (Privacidade,
 * Auditoria, Diagnóstico) segue de fora — nenhuma das 3 seções foi
 * construída ainda, mesma disciplina do item 54 (sidebar só lista o que a
 * fase implementa de fato); fica para a fase que as construir.
 */
const NAV_ITEMS: AdminNavItem[] = [
  { section: "organizacao", label: "Dados e branding", path: "/app/admin/organization" },
  { section: "usuarios", label: "Usuários e equipes", path: "/app/admin/users" },
  { section: "pipelines", label: "Pipelines e etapas", path: "/app/admin/pipelines" },
];

const INTEGRATIONS_ITEM: AdminNavItem = { section: "integracoes", label: "Todas as integrações", path: "/app/admin/integrations" };

/*
 * Grupo "Inteligência Artificial" (Fase 12, doc 05 §9.7/§13, doc 07 §2.17):
 * Visão geral + Agentes. "Execuções" (rota `/app/admin/ai/runs`, item
 * próprio no wireframe) fica fora por ora — não faz parte do escopo desta
 * fase (doc 08: "editor de agente + custo de IA"), mesma disciplina acima;
 * a rota continua em `StubPage` até a fase que a construir.
 */
const AI_NAV_ITEMS: AdminNavItem[] = [
  { section: "ia-visao", label: "Visão geral", path: "/app/admin/ai" },
  { section: "agentes", label: "Agentes", path: "/app/admin/ai/agents" },
];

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
 *
 * Correção crítica de responsividade (Fase 12): abaixo de `lg` (1024px) os
 * 220px fixos desta sub-sidebar, somados aos 216px (ou 64px recolhidos) da
 * sidebar principal do App Shell, deixavam de 100 a 330px de largura real
 * para o conteúdo — squeeze severo (rótulos partidos em várias linhas,
 * campos ilegíveis), mesmo sem gerar scroll horizontal global (por isso as
 * validações "sem overflow em 1366/390px" de fases anteriores não pegavam
 * o problema: cada coluna cabia no espaço mínimo que sobrava, só que esse
 * espaço era inutilizável). Abaixo de `lg`, a sidebar vira uma barra
 * horizontal de pills roláveis no topo (sem os agrupamentos "Organização"/
 * "Integrações", que viram só espaçamento, não informação essencial); a
 * partir de `lg` mantém o layout vertical original, sem mudança visual.
 */
export function AdminLayout({ active, title, description, actions, children }: AdminLayoutProps) {
  const navigate = useNavigate();
  const allItems = [...NAV_ITEMS, INTEGRATIONS_ITEM, ...AI_NAV_ITEMS];

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <nav
        aria-label="Navegação de Administração"
        className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-border bg-surface px-2 py-2 lg:hidden"
      >
        {allItems.map((item) => (
          <AdminNavPill key={item.section} item={item} active={active === item.section} onNavigate={() => navigate({ to: item.path })} />
        ))}
      </nav>
      <aside className="hidden w-[220px] flex-shrink-0 border-r border-border bg-surface px-2 py-4 lg:block">
        <div className="mb-3 flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Organização</span>
          {NAV_ITEMS.map((item) => (
            <AdminNavLink key={item.section} item={item} active={active === item.section} onNavigate={() => navigate({ to: item.path })} />
          ))}
        </div>
        <div className="mb-3 flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Integrações</span>
          <AdminNavLink item={INTEGRATIONS_ITEM} active={active === "integracoes"} onNavigate={() => navigate({ to: INTEGRATIONS_ITEM.path })} />
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Inteligência Artificial</span>
          {AI_NAV_ITEMS.map((item) => (
            <AdminNavLink key={item.section} item={item} active={active === item.section} onNavigate={() => navigate({ to: item.path })} />
          ))}
        </div>
      </aside>
      <div className="mx-auto flex min-w-0 flex-1 flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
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

function AdminNavPill({ item, active, onNavigate }: { item: AdminNavItem; active: boolean; onNavigate: () => void }) {
  return (
    <a
      href={item.path}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
      className="flex h-8 flex-shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 font-sans text-[12.5px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:border-accent aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {item.label}
    </a>
  );
}
