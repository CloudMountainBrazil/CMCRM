import { useEffect, useMemo, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { DropdownMenu } from "radix-ui";
import type { Organization, Session, User } from "mock-data";
import { ALL_NAV_ITEMS, NAV_ADMIN, NAV_GROUPS, NAV_TOP, type NavItem } from "./nav";
import type { NavCounts } from "./useSession";
import { ChevronDownIcon, CollapseIcon, MoreIcon, OrgMark } from "./icons";
import { signOut } from "./auth";

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  organization: Organization | null;
  session: Session | null;
  currentUser: User | null;
  navCounts: NavCounts;
}

/** Nomes de organização simulados só para a interação "trocar organização simulada" (doc 05 §9.1). */
function useSimulatedOrgSwitch(realName: string | undefined) {
  const options = useMemo(
    () => [realName ?? "CloudMountain Solutions", "Atlas Participações (demo)", "Porto Sul Holding (demo)"],
    [realName],
  );
  const [active, setActive] = useState(options[0]!);
  return { options, active, setActive };
}

/**
 * Abaixo de 768px a sidebar recolhe automaticamente para a régua de ícones
 * (mesmo visual do recolhimento manual) — sem isso, os 216px fixos da
 * sidebar somados à topbar estouram os 390px exigidos pela validação da
 * Fase 4 (doc 08). Decisão local, o wireframe do Gate C é desktop-first e
 * não define esse comportamento.
 */
function useIsNarrowViewport(breakpointPx = 768): boolean {
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < breakpointPx,
  );

  useEffect(() => {
    const query = window.matchMedia(`(max-width: ${breakpointPx - 1}px)`);
    const listener = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }, [breakpointPx]);

  return isNarrow;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase();
}

function NavLink({ item, count, isActive }: { item: NavItem; count?: number; isActive: boolean }) {
  const Icon = item.icon;
  const navigate = useNavigate();
  // Âncora + navegação manual, não `<Link>`: o `<Link>` do TanStack Router
  // força `aria-current`/`data-status` sozinho sempre que `to` bate com a
  // URL atual, sem respeitar props do chamador — isso quebraria tanto os
  // apelidos de nav que apontam para a mesma rota do item canônico (ex.
  // "Pipeline" → `/app/opportunities`, decisão 17) quanto o item
  // "Administração", que precisa ficar ativo em qualquer sub-rota de
  // `/app/admin/*`, não só em correspondência exata.
  return (
    <a
      href={item.path}
      title={item.label}
      aria-current={isActive ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        void navigate({ to: item.path });
      }}
      className="flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-[13px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      <Icon />
      <span className="flex-1 truncate">{item.label}</span>
      {count ? (
        <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-[11px] font-semibold text-text-muted">
          {count}
        </span>
      ) : null}
    </a>
  );
}

export function Sidebar({ collapsed, onToggleCollapse, organization, session, currentUser, navCounts }: SidebarProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const orgSwitch = useSimulatedOrgSwitch(organization?.displayName);
  const isNarrow = useIsNarrowViewport();
  const effectiveCollapsed = collapsed || isNarrow;

  const canonicalLabelForPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of [...ALL_NAV_ITEMS]) {
      if (!map.has(item.path)) map.set(item.path, item.label);
    }
    return map;
  }, []);

  function isActive(item: NavItem): boolean {
    return pathname === item.path && canonicalLabelForPath.get(item.path) === item.label;
  }

  function countFor(item: NavItem): number | undefined {
    return item.countKey ? navCounts[item.countKey] : undefined;
  }

  const showAdmin = session?.permissions.canManageTeam ?? false;

  return (
    <aside
      data-collapsed={effectiveCollapsed}
      className="flex h-full w-[216px] flex-shrink-0 flex-col border-r border-border bg-surface transition-[width] data-[collapsed=true]:w-16"
    >
      <div className="flex h-14 flex-shrink-0 items-center gap-1.5 border-b border-border px-2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="flex h-9 flex-1 items-center gap-2 overflow-hidden rounded-md px-1.5 text-left hover:bg-neutral-100"
            >
              <OrgMark />
              {!effectiveCollapsed ? (
                <>
                  <span className="flex-1 truncate font-sans text-[13px] font-semibold text-text">
                    {orgSwitch.active}
                  </span>
                  <ChevronDownIcon className="text-text-muted" />
                </>
              ) : null}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              className="z-50 min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card"
            >
              {orgSwitch.options.map((name) => (
                <DropdownMenu.Item
                  key={name}
                  onSelect={() => orgSwitch.setActive(name)}
                  className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  {name}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        {!effectiveCollapsed && !isNarrow ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Recolher menu"
            aria-label="Recolher menu"
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
          >
            <CollapseIcon />
          </button>
        ) : null}
      </div>

      <nav aria-label="Navegação principal" className="flex-1 overflow-y-auto px-2 py-2">
        {effectiveCollapsed && !isNarrow ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Expandir menu"
            aria-label="Expandir menu"
            className="mb-2 flex h-9 w-full items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
          >
            <CollapseIcon className="rotate-180" />
          </button>
        ) : null}

        <div className="mb-1 flex flex-col gap-0.5">
          {NAV_TOP.map((item) => (
            <NavLink key={item.label} item={item} count={countFor(item)} isActive={isActive(item)} />
          ))}
        </div>

        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="mb-1">
            {!effectiveCollapsed && group.title ? (
              <div className="px-2.5 pb-1 pt-2.5 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
                {group.title}
              </div>
            ) : null}
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavLink key={item.label} item={item} count={countFor(item)} isActive={isActive(item)} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      {showAdmin ? (
        <div className="px-2 pb-1">
          <NavLink item={NAV_ADMIN} isActive={pathname.startsWith("/app/admin")} />
        </div>
      ) : null}

      <div className="flex flex-shrink-0 items-center gap-2 border-t border-border p-2.5">
        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-mist font-sans text-[12px] font-semibold text-accent">
          {currentUser ? initials(currentUser.name) : "…"}
        </div>
        {!effectiveCollapsed ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-sans text-[13px] font-semibold text-text">
              {currentUser?.name ?? "Carregando…"}
            </span>
            <span className="truncate font-sans text-[11.5px] text-text-muted">{currentUser?.jobRole ?? ""}</span>
          </div>
        ) : null}
        {!effectiveCollapsed ? (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Menu do usuário"
                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
              >
                <MoreIcon />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                className="z-50 min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card"
              >
                <DropdownMenu.Item className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent">
                  Preferências pessoais
                </DropdownMenu.Item>
                <DropdownMenu.Item className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent">
                  Conectar e-mail e calendário
                </DropdownMenu.Item>
                <DropdownMenu.Item className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent">
                  Ajuda
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  onSelect={() => {
                    signOut();
                    window.location.assign("/login");
                  }}
                  className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-danger outline-none data-[highlighted]:bg-danger-bg"
                >
                  Sair
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
      </div>
    </aside>
  );
}
