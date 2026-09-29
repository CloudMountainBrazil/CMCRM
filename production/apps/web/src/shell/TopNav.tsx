import { useMemo } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { NavigationMenu } from "radix-ui";
import { ALL_NAV_ITEMS, NAV_ADMIN, NAV_GROUPS, NAV_TOP, type NavItem } from "./nav.js";
import type { NavCounts } from "./useSession.js";
import { ChevronDownIcon } from "./icons";

export interface TopNavProps {
  navCounts: NavCounts;
  /**
   * Mesmo gate de `SidebarProps.presalesConfigured` (Fase 3 do doc 14, escopo 4, D21):
   * `requiresPresales` — Mensagens e Propostas — só aparece com a integração ligada.
   */
  presalesConfigured: boolean;
}

/**
 * Doc 14 Fase 5: item ativo por PATH+ABA, não só por path — "Relatórios", "Pipeline em
 * risco" e "Qualidade dos dados" apontam para a mesma rota `/app/reports` distinguidos pelo
 * campo `tab`. Cópia literal de `estaAtivo` em `Sidebar.tsx`: nem `nav.ts` nem `Sidebar.tsx`
 * exportam essa função, e o escopo da tarefa B1 não inclui tocar em nenhum dos dois — B2
 * depende de `nav.ts` estável para a integração.
 */
function estaAtivo(
  item: NavItem,
  pathname: string,
  abaAtiva: string | null,
  rotuloCanonicoPorPath: Map<string, string>,
): boolean {
  if (pathname !== item.path) return false;
  if (item.tab) return abaAtiva === item.tab;
  const irmaoComAba = ALL_NAV_ITEMS.some((outro) => outro.path === item.path && outro.tab);
  if (irmaoComAba && abaAtiva) return false;
  return rotuloCanonicoPorPath.get(item.path) === item.label;
}

/**
 * Âncora + navegação manual, não `<Link>` do TanStack Router — mesma técnica de `NavLink` em
 * `Sidebar.tsx`, pelo mesmo motivo: o `<Link>` força `aria-current`/`data-status` sozinho
 * sempre que `to` bate com a URL atual, sem respeitar o estado de ABA calculado por
 * `estaAtivo` acima. Embrulhado em `NavigationMenu.Link` (`asChild`) para herdar o
 * fechamento por teclado/Escape do Radix sem duplicar essa mecânica aqui.
 */
function NavMenuLink({
  item,
  count,
  isActive,
}: {
  item: NavItem;
  count?: number;
  isActive: boolean;
}) {
  const Icon = item.icon;
  const navigate = useNavigate();
  const href = item.tab ? `${item.path}?tab=${item.tab}` : item.path;
  return (
    <NavigationMenu.Link asChild active={isActive}>
      <a
        href={href}
        title={item.label}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void navigate({ to: item.path, search: item.tab ? { tab: item.tab } : {} });
        }}
        className="flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-[13px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text data-[active]:bg-mist data-[active]:font-semibold data-[active]:text-accent"
      >
        <Icon />
        <span className="flex-1 truncate">{item.label}</span>
        {count ? (
          <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-[11px] font-semibold text-text-muted">
            {count}
          </span>
        ) : null}
      </a>
    </NavigationMenu.Link>
  );
}

/**
 * Menu de topo do App Shell (plano de fidelidade de interface, remoção da barra lateral):
 * 4 grupos de `NAV_GROUPS` em menus suspensos de uma coluna, os links diretos de `NAV_TOP` e
 * `NAV_ADMIN` isolado à direita — mesma estrutura de dados de `Sidebar.tsx`, peça nova
 * (`NavigationMenu` do Radix) porque a barra lateral vai embora, não porque o comportamento
 * mudou. Esta tarefa (B1) só cria o componente; quem o encaixa no App Shell é a B2.
 *
 * "Administração" fica sem gate de permissão aqui pelo mesmo motivo documentado em
 * `Sidebar.tsx`: em produção ela é visível para qualquer membro autenticado (decisão real do
 * Gate F, Fase 1) — só a escrita é bloqueada no backend. `NavItem.requiresManageTeam` existe
 * no tipo mas não tem fonte de dado nenhuma em `useSession.ts`/`ShellData`; gateá-la aqui
 * esconderia Administração de todo mundo (nenhum chamador tem `canManageTeam` para passar) e
 * quebraria, na prática, o que a Sidebar hoje mostra.
 */
export function TopNav({ navCounts, presalesConfigured }: TopNavProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchTab = useRouterState({
    select: (state) => (state.location.search as { tab?: string }).tab,
  });

  const isNavItemVisible = (item: NavItem) => !item.requiresPresales || presalesConfigured;

  const visibleNavTop = useMemo(
    () => NAV_TOP.filter(isNavItemVisible),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presalesConfigured],
  );

  const canonicalLabelForPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of ALL_NAV_ITEMS) {
      const key = item.tab ? `${item.path}?${item.tab}` : item.path;
      if (!map.has(key)) map.set(key, item.label);
    }
    return map;
  }, []);

  const isActive = (item: NavItem) =>
    estaAtivo(
      item,
      pathname,
      typeof searchTab === "string" ? searchTab : null,
      canonicalLabelForPath,
    );

  function countFor(item: NavItem): number | undefined {
    return item.countKey ? navCounts[item.countKey] : undefined;
  }

  return (
    /*
     * Tarefa B2 (remoção da barra lateral) — equivalente ao que `estaRecolhida` fazia na
     * `Sidebar.tsx`: lá a barra virava régua de ícones abaixo de 1024px (faixa "intermediária")
     * e ficava sempre recolhida abaixo de 768px ("telefone"). Um menu de TOPO não tem para onde
     * recolher — a régua de ícones da Sidebar significa largura vertical sobrando, aqui a
     * largura é HORIZONTAL e é exatamente o recurso escasso. Em vez de recriar
     * `useFaixaDeLargura` para esconder itens, a barra ganha rolagem horizontal
     * (`overflow-x-auto`) e cada item fica `flex-shrink-0`: abaixo de ~1024px (mesma fronteira
     * "intermediária"/"ampla" da Sidebar) os itens deixam de caber lado a lado e a barra rola em
     * vez de espremer rótulo até virar ilegível ou vazar por cima do conteúdo — preserva a
     * mesma intenção (nunca transbordar), sem esconder nenhum item.
     */
    <NavigationMenu.Root
      aria-label="Navegação principal"
      className="relative flex h-14 flex-shrink-0 items-center overflow-x-auto border-b border-border bg-surface px-2"
    >
      <NavigationMenu.List className="flex w-full items-center gap-0.5">
        {visibleNavTop.map((item) => (
          <NavigationMenu.Item key={item.label} className="flex-shrink-0">
            <NavMenuLink item={item} count={countFor(item)} isActive={isActive(item)} />
          </NavigationMenu.Item>
        ))}

        {NAV_GROUPS.map((group) => (
          <NavigationMenu.Item
            key={group.title}
            value={group.title}
            className="relative flex-shrink-0"
          >
            <NavigationMenu.Trigger className="group flex h-9 items-center gap-1 rounded-md px-2.5 font-sans text-[13px] text-text-soft outline-none transition-colors hover:bg-neutral-100 hover:text-text data-[state=open]:bg-neutral-100 data-[state=open]:text-text">
              {group.title}
              <ChevronDownIcon
                aria-hidden="true"
                className="transition-transform group-data-[state=open]:rotate-180"
              />
            </NavigationMenu.Trigger>
            <NavigationMenu.Content className="absolute left-0 top-full z-50 min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card">
              <ul className="flex flex-col gap-0.5">
                {group.items.filter(isNavItemVisible).map((item) => (
                  <li key={item.label}>
                    <NavMenuLink item={item} count={countFor(item)} isActive={isActive(item)} />
                  </li>
                ))}
              </ul>
            </NavigationMenu.Content>
          </NavigationMenu.Item>
        ))}

        <NavigationMenu.Item className="ml-auto flex-shrink-0">
          <NavMenuLink item={NAV_ADMIN} isActive={pathname.startsWith("/app/admin")} />
        </NavigationMenu.Item>
      </NavigationMenu.List>
    </NavigationMenu.Root>
  );
}
