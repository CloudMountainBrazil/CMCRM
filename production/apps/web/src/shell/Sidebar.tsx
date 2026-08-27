import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { DropdownMenu } from "radix-ui";
import { signOut } from "../auth/oidc.js";
import { ALL_NAV_ITEMS, NAV_ADMIN, NAV_GROUPS, NAV_TOP, type NavItem } from "./nav.js";
import type { NavCounts, ShellOrganization, ShellUser } from "./useSession.js";
import { CollapseIcon, MoreIcon, OrgMark } from "./icons.js";

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  organization: ShellOrganization | null;
  user: ShellUser | null;
  navCounts: NavCounts;
  /** Fase 11.4 Parte C: gate real de `NavItem.requiresWhatsapp` ("Mensagens"), mesmo padrão de `requiresManageTeam`. */
  whatsappConfigured: boolean;
  /**
   * Fase 3 do doc 14 (escopo 4, D21), reduzido pela F4 do doc 16 (D37): gate de
   * `NavItem.requiresPresales` — hoje só Propostas —, alimentado por `unlocked.proposals` do
   * catálogo de integrações.
   */
  presalesConfigured: boolean;
}

/**
 * Em qual das três faixas de largura a janela está.
 *
 * Antes da Fase 7 do doc 19 havia só duas, e a fronteira ficava em 768px: abaixo dela a barra
 * recolhia sozinha para a régua de ícones (senão os 216px fixos estouravam os 390px exigidos
 * pela validação da Fase 4 do doc 08), acima ela ficava expandida. O problema é que **768px
 * cai do lado de cima**: a barra ocupava 216 de 768 pixels — 28% da largura da janela — e
 * sobravam 552px de conteúdo. Foi medido nas Fases 5 e 6, declarado nas duas como assunto
 * desta, e é o que distorcia toda captura de tablet.
 *
 * A faixa `intermediaria` (768px até 1023px) resolve isso: recolhe por PADRÃO, e continua
 * oferecendo o controle. Recolher sem oferecer o controle é o comportamento de telefone, onde
 * expandir não caberia de qualquer jeito.
 */
type FaixaDeLargura = "telefone" | "intermediaria" | "ampla";

function faixaDaJanela(): FaixaDeLargura {
  if (typeof window === "undefined") return "ampla";
  if (window.innerWidth < 768) return "telefone";
  if (window.innerWidth < 1024) return "intermediaria";
  return "ampla";
}

function useFaixaDeLargura(): FaixaDeLargura {
  const [faixa, setFaixa] = useState(faixaDaJanela);

  useEffect(() => {
    /*
     * Duas consultas, não um `resize`: `matchMedia` só dispara quando a janela CRUZA a
     * fronteira, e é isso que interessa aqui. Um ouvinte de `resize` recalcularia a cada
     * pixel arrastado para devolver o mesmo valor.
     */
    const consultas = [
      window.matchMedia("(max-width: 767px)"),
      window.matchMedia("(max-width: 1023px)"),
    ];
    const aoCruzar = () => setFaixa(faixaDaJanela());
    for (const consulta of consultas) consulta.addEventListener("change", aoCruzar);
    return () => {
      for (const consulta of consultas) consulta.removeEventListener("change", aoCruzar);
    };
  }, []);

  return faixa;
}

/**
 * A barra está recolhida?
 *
 * | Faixa           | Padrão                  | Controle disponível |
 * |-----------------|-------------------------|---------------------|
 * | telefone        | recolhida, sempre       | não (não caberia)   |
 * | intermediária   | recolhida               | sim                 |
 * | ampla           | o que o App Shell disser| sim                 |
 */
function estaRecolhida(
  faixa: FaixaDeLargura,
  recolhidaNoAppShell: boolean,
  expandidaPorEscolha: boolean,
): boolean {
  if (faixa === "telefone") return true;
  if (faixa === "intermediaria") return !expandidaPorEscolha;
  return recolhidaNoAppShell;
}

/**
 * Doc 14 Fase 5: itens que compartilham path se distinguem pela ABA. "Relatórios" (sem aba)
 * só fica ativo quando não há aba selecionada; "Pipeline em risco" só quando a aba dele está
 * na URL. Comparar apenas o pathname acenderia os três ao mesmo tempo.
 *
 * Pura de propósito (doc 19 Fase 7): não lê nada do render, então mora fora do componente.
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
  // apelidos de nav que apontam para a mesma rota do item canônico (na Fase 5
  // do doc 14 sobraram só os que se distinguem por ABA — "Pipeline em risco"
  // e "Qualidade dos dados") quanto o item "Administração", que precisa ficar
  // ativo em qualquer sub-rota de `/app/admin/*`, não só em correspondência
  // exata.
  const href = item.tab ? `${item.path}?tab=${item.tab}` : item.path;
  return (
    <a
      href={href}
      title={item.label}
      aria-current={isActive ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        // A aba viaja na query: é o que faz o item de menu abrir a seção certa, e o que
        // permite ao usuário guardar/compartilhar o link daquela aba.
        void navigate({ to: item.path, search: item.tab ? { tab: item.tab } : {} });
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

/**
 * Rodapé da barra: quem está usando o produto, e o menu da conta.
 *
 * Componente próprio desde a Fase 7 do doc 19 — não por tamanho, por assunto: ele só depende
 * de `user` e de a barra estar recolhida, e não participa de nenhuma decisão de navegação.
 */
function RodapeDoUsuario({ user, recolhida }: { user: ShellUser | null; recolhida: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="flex flex-shrink-0 items-center gap-2 border-t border-border p-2.5">
      <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-mist font-sans text-[12px] font-semibold text-accent">
        {user ? initials(user.name) : "…"}
      </div>
      {!recolhida ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-sans text-[13px] font-semibold text-text">
            {user?.name ?? "Carregando…"}
          </span>
          <span className="truncate font-sans text-[11.5px] text-text-muted">
            {user?.email ?? ""}
          </span>
        </div>
      ) : null}
      {!recolhida ? (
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
              <DropdownMenu.Item
                onSelect={() => {
                  void navigate({ to: "/app/my-account" });
                }}
                className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
              >
                Minha conta
              </DropdownMenu.Item>
              <DropdownMenu.Item className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent">
                Ajuda
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                onSelect={() => {
                  void signOut();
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
  );
}

/**
 * Sidebar do App Shell real (Fase 0 do plano de fidelidade de interface),
 * adaptado de `prototype/apps/web/src/shell/Sidebar.tsx`: mantém toda a
 * estrutura visual (grupos, active state, badges de contador, avatar com
 * iniciais, menu do usuário), mas troca os tipos mock (`Organization`/
 * `Session`/`User` de `mock-data`) pelos tipos reais de `useSession.ts`, e
 * remove a interação de "trocar organização simulada" — produção não tem
 * multi-org por sessão, então mostra só o nome real da organização, sem
 * dropdown de troca.
 */
export function Sidebar({
  collapsed,
  onToggleCollapse,
  organization,
  user,
  navCounts,
  whatsappConfigured,
  presalesConfigured,
}: SidebarProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchTab = useRouterState({
    select: (state) => (state.location.search as { tab?: string }).tab,
  });
  const faixa = useFaixaDeLargura();
  /*
   * A escolha de quem está usando vence o padrão da faixa, mas só enquanto a janela continua
   * naquela faixa: quem expandiu a barra em tablet e depois estreitou para telefone não pode
   * ficar com 216px de barra num aparelho de 360.
   *
   * A faixa é guardada JUNTO com a escolha, e não zerada por um efeito quando a janela cruza a
   * fronteira. Um `useEffect` que chama `setState` renderiza duas vezes — uma com o valor
   * velho e outra com o corrigido — e o lint reprova exatamente isso. Aqui a comparação
   * acontece no próprio render: a escolha vale onde foi feita, e em qualquer outra faixa o
   * padrão volta sozinho, sem passo intermediário.
   */
  const [escolhaDeRecolhimento, setEscolhaDeRecolhimento] = useState<{
    faixa: FaixaDeLargura;
    expandida: boolean;
  } | null>(null);
  const expandidaPorEscolha =
    escolhaDeRecolhimento?.faixa === faixa && escolhaDeRecolhimento.expandida;

  const isNarrow = faixa === "telefone";
  const effectiveCollapsed = estaRecolhida(faixa, collapsed, expandidaPorEscolha);
  const alternarRecolhimento =
    faixa === "intermediaria"
      ? () => setEscolhaDeRecolhimento({ faixa, expandida: !expandidaPorEscolha })
      : onToggleCollapse;

  /**
   * Fase 3 do doc 14: um único predicado de gate para TODOS os itens, em vez de filtrar só o
   * `NAV_TOP`. Antes desta fase os grupos (`NAV_GROUPS`) não passavam por filtro nenhum — o que
   * bastava enquanto só "Mensagens" tinha gate, e deixaria Propostas visível sem a
   * integração se o filtro não fosse generalizado aqui.
   */
  const isNavItemVisible = useCallback(
    (item: NavItem) => {
      if (item.requiresWhatsapp && !whatsappConfigured) return false;
      if (item.requiresPresales && !presalesConfigured) return false;
      return true;
    },
    [whatsappConfigured, presalesConfigured],
  );

  const visibleNavTop = useMemo(() => NAV_TOP.filter(isNavItemVisible), [isNavItemVisible]);

  /**
   * Desempate por rótulo canônico: dois itens que apontam para o mesmo path sem aba (não há
   * nenhum hoje — a Fase 5 do doc 14 desfez os dois casos que existiam) marcariam os dois como
   * ativos, então só o primeiro registrado vence.
   */
  const canonicalLabelForPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of [...ALL_NAV_ITEMS]) {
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
    <aside
      data-collapsed={effectiveCollapsed}
      className="flex h-full w-[216px] flex-shrink-0 flex-col border-r border-border bg-surface transition-[width] data-[collapsed=true]:w-16"
    >
      <div className="flex h-14 flex-shrink-0 items-center gap-1.5 border-b border-border px-2">
        <div className="flex h-9 flex-1 items-center gap-2 overflow-hidden rounded-md px-1.5">
          <OrgMark />
          {!effectiveCollapsed ? (
            <span className="flex-1 truncate font-sans text-[13px] font-semibold text-text">
              {organization?.name ?? "…"}
            </span>
          ) : null}
        </div>
        {!effectiveCollapsed && !isNarrow ? (
          <button
            type="button"
            onClick={alternarRecolhimento}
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
            onClick={alternarRecolhimento}
            title="Expandir menu"
            aria-label="Expandir menu"
            className="mb-2 flex h-9 w-full items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
          >
            <CollapseIcon className="rotate-180" />
          </button>
        ) : null}

        <div className="mb-1 flex flex-col gap-0.5">
          {visibleNavTop.map((item) => (
            <NavLink
              key={item.label}
              item={item}
              count={countFor(item)}
              isActive={isActive(item)}
            />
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
              {group.items.filter(isNavItemVisible).map((item) => (
                <NavLink
                  key={item.label}
                  item={item}
                  count={countFor(item)}
                  isActive={isActive(item)}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* "Administração" fica visível para qualquer membro autenticado (decisão real já
          tomada e testada no Gate F, Fase 1, doc 10 §6 v1.2 item 8) — leitura aberta a todos,
          só a escrita é bloqueada de verdade pelo backend (OrgAdminGuard). Diferente do
          protótipo, que usa session.permissions.canManageTeam (mock inexistente em produção). */}
      <div className="px-2 pb-1">
        <NavLink item={NAV_ADMIN} isActive={pathname.startsWith("/app/admin")} />
      </div>

      <RodapeDoUsuario user={user} recolhida={effectiveCollapsed} />
    </aside>
  );
}
