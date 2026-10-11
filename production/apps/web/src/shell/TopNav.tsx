import { useMemo, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { NavigationMenu } from "radix-ui";
import { ALL_NAV_ITEMS, NAV_ADMIN, NAV_GROUPS, NAV_TOP, type NavItem } from "./nav.js";
import type { NavCounts } from "./useSession.js";
import { ChevronDownIcon } from "./icons";
import logo from "../assets/logo-lockup-dark.png";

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
  emBarra,
}: {
  item: NavItem;
  count?: number;
  isActive: boolean;
  /**
   * Fase 2-A (barra escura): o MESMO componente marca o item tanto DENTRO da barra escura
   * (NAV_TOP e NAV_ADMIN, fundo --nav-bg) quanto DENTRO do painel suspenso claro de
   * `NavigationMenu.Content` (NAV_GROUPS, fundo bg-surface) — dois contextos visuais para a
   * mesma marcacao. `emBarra` escolhe o par de cores certo; sem ele, troca de classe por
   * busca-e-substitui escureceria tambem os itens do painel, que tem de continuar claros.
   */
  emBarra: boolean;
}) {
  const Icon = item.icon;
  const navigate = useNavigate();
  const href = item.tab ? `${item.path}?tab=${item.tab}` : item.path;
  // Par de classes por contexto (ver `emBarra` acima) — sem isto o item do painel suspenso
  // herdaria a cor escura da barra.
  const classesDoItem = emBarra
    ? "flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-sm text-nav-text-muted transition-colors hover:bg-nav-hover-bg hover:text-nav-text data-[active]:bg-nav-active-bg data-[active]:font-semibold data-[active]:text-nav-active-text"
    : "flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-sm text-text-soft transition-colors hover:bg-neutral-100 hover:text-text data-[active]:bg-mist data-[active]:font-semibold data-[active]:text-accent";
  const classesDoContador = emBarra
    ? "rounded-full bg-nav-hover-bg px-1.5 py-0.5 text-[11px] font-semibold text-nav-text"
    : "rounded-full bg-neutral-100 px-1.5 py-0.5 text-[11px] font-semibold text-text-muted";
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
        className={classesDoItem}
      >
        <Icon />
        <span className="flex-1 truncate">{item.label}</span>
        {count ? <span className={classesDoContador}>{count}</span> : null}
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

  /**
   * Defeito 3 (medido no navegador, 1850px, 29/09): com o painel fora do fluxo no
   * `NavigationMenu.Viewport`, ele sempre nascia em `left:0` do Root — "Vendas", no meio da
   * barra, abria o painel a mais de 700px do botão clicado. `Root` controlado (`value` +
   * `onValueChange`, em vez de deixar o Radix decidir sozinho) é o que dá o gancho para medir:
   * a cada abertura, a posição do TRIGGER que disparou é lida do próprio DOM (`triggersRef`,
   * populado pelo `ref` de cada `Trigger` abaixo) e vertida em `viewportLeft`, aplicado como
   * `style.left` do Viewport — sem tocar no `overflow-x-auto` nem devolver o painel ao invólucro
   * que rola (isso traria de volta o Defeito 1).
   */
  const rootRef = useRef<HTMLElement | null>(null);
  const triggersRef = useRef(new Map<string, HTMLButtonElement>());
  const [openValue, setOpenValue] = useState("");
  const [viewportLeft, setViewportLeft] = useState(0);

  function abrirEAlinhar(valor: string) {
    setOpenValue(valor);
    const trigger = triggersRef.current.get(valor);
    const root = rootRef.current;
    if (!valor || !trigger || !root) return;
    // Largura do painel: mesmo `min-w-[220px]` do `NavigationMenu.Content` abaixo. Clampar
    // pela borda direita do Root é o que evita o painel vazar da tela quando o trigger está
    // perto dela (caso de "Inteligência" em telas estreitas).
    const larguraPainel = 220;
    const rectTrigger = trigger.getBoundingClientRect();
    const rectRoot = root.getBoundingClientRect();
    const esquerdaDesejada = rectTrigger.left - rectRoot.left;
    const esquerdaMaxima = rectRoot.width - larguraPainel - 8;
    setViewportLeft(Math.max(0, Math.min(esquerdaDesejada, esquerdaMaxima)));
  }

  return (
    /*
     * Tarefa B2 (remoção da barra lateral) — equivalente ao que `estaRecolhida` fazia na
     * `Sidebar.tsx`: lá a barra virava régua de ícones abaixo de 1024px (faixa "intermediária")
     * e ficava sempre recolhida abaixo de 768px ("telefone"). Um menu de TOPO não tem para onde
     * recolher — a régua de ícones da Sidebar significa largura vertical sobrando, aqui a
     * largura é HORIZONTAL e é exatamente o recurso escasso. Em vez de recriar
     * `useFaixaDeLargura` para esconder itens, a barra ganha rolagem horizontal e cada item
     * fica `flex-shrink-0`: abaixo de ~1024px (mesma fronteira "intermediária"/"ampla" da
     * Sidebar) os itens deixam de caber lado a lado e a barra rola em vez de espremer rótulo
     * até virar ilegível ou vazar por cima do conteúdo — preserva a mesma intenção (nunca
     * transbordar), sem esconder nenhum item.
     *
     * Defeitos 1 e 2 (medidos no navegador, 1850px, 29/09) moraram os dois no MESMO Root que
     * fazia tudo de uma vez: `overflow-x-auto` direto aqui recortava nos dois eixos (CSS
     * Overflow §3 — overflow-x:auto força overflow-y:auto implícito) e ceifava o painel do
     * submenu, que precisa descer além dos 56px da barra; e "Administração" competia por
     * espaço dentro da MESMA lista que rola, então o `ml-auto` que já existia nela não tinha
     * efeito de verdade. O Root agora só monta a moldura (sem overflow, sem cortar nada) e
     * delega cada responsabilidade a uma peça própria, abaixo.
     */
    <NavigationMenu.Root
      ref={rootRef}
      aria-label="Navegação principal"
      className="relative flex h-14 flex-shrink-0 items-center border-b border-nav-border bg-nav-bg px-2"
      value={openValue}
      onValueChange={abrirEAlinhar}
    >
      {/*
       * Logomarca (decisao do dono, 11/10): primeiro elemento da barra, antes dos itens de
       * navegacao. `shrink-0` porque ela nunca pode perder espaco para o restante do
       * conteudo -- mesma classe que a Tarefa 2 (barra unica) vai herdar.
       */}
      <img
        src={logo}
        alt="CMCRM"
        className="mr-2 h-9 w-auto max-w-[210px] object-contain shrink-0"
      />
      {/*
       * Defeito 1: o `overflow-x-auto` migra para ESTE invólucro interno — só a List de
       * NAV_TOP/NAV_GROUPS rola, o Root não recorta mais nada. O painel do submenu escapa do
       * invólucro de outra forma: usando o `NavigationMenu.Viewport` do Radix (fora deste
       * invólucro, ver abaixo) — com um Viewport no ar, `NavigationMenu.Content` é desenhado
       * onde o Viewport está no JSX, não onde o Trigger/Item está, então o painel nunca é
       * filho do invólucro que rola e nunca é ceifado por ele. `w-max` na List (em vez do
       * antigo `w-full`) é o que permite ao conteúdo crescer além da largura visível para essa
       * rolagem existir.
       */}
      <div
        className="flex-1 overflow-x-auto"
        // A barra rola na horizontal e o painel medido em `abrirEAlinhar` fica desatualizado se
        // o trigger se mover embaixo dele — em vez de perseguir o trigger a cada pixel de
        // rolagem, fecha o painel aberto. Mais simples e não há relato do dono de expectativa
        // contrária.
        onScroll={() => setOpenValue("")}
      >
        <NavigationMenu.List className="flex w-max items-center gap-0.5">
          {visibleNavTop.map((item) => (
            <NavigationMenu.Item key={item.label} className="flex-shrink-0">
              <NavMenuLink item={item} count={countFor(item)} isActive={isActive(item)} emBarra />
            </NavigationMenu.Item>
          ))}

          {NAV_GROUPS.map((group) => {
            // `NavGroup.title` é opcional no tipo (`nav.ts`), mas os 4 grupos existentes sempre
            // o definem — `??  ""` só satisfaz o compilador para a chave do Map, sem mudar
            // comportamento (o mesmo `group.title` já era passado cru ao `value` do Item).
            const valorDoGrupo = group.title ?? "";
            return (
              <NavigationMenu.Item
                key={valorDoGrupo}
                value={valorDoGrupo}
                className="relative flex-shrink-0"
              >
                <NavigationMenu.Trigger
                  ref={(el) => {
                    if (el) triggersRef.current.set(valorDoGrupo, el);
                    else triggersRef.current.delete(valorDoGrupo);
                  }}
                  // Defeito 1 (revisão a11y, WCAG 2.4.7): `outline-none` sem substituto apagava
                  // o foco de teclado nos 4 gatilhos. A primeira correção manteve `outline-none`
                  // e somou `focus-visible:outline-*` ao lado — o dono mediu no navegador (Tab
                  // real, `getComputedStyle`) e achou `outline-style` ainda "none": largura e
                  // cor do accent chegavam, o estilo não, porque as duas classes vivem na MESMA
                  // camada de utilitários e `outline-none` não perde por especificidade sozinha
                  // aqui. O conserto certo é não competir: sem `outline-none`, o reset global de
                  // `styles.css` (`:focus-visible { outline: 2px solid var(--accent) }`) aplica
                  // sozinho, sem utilitário nenhum do lado de cá para vencer por camada.
                  className="group flex h-9 items-center gap-1 rounded-md px-2.5 font-sans text-sm text-nav-text-muted transition-colors hover:bg-nav-hover-bg hover:text-nav-text data-[state=open]:bg-nav-hover-bg data-[state=open]:text-nav-text"
                >
                  {group.title}
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="transition-transform group-data-[state=open]:rotate-180"
                  />
                </NavigationMenu.Trigger>
                <NavigationMenu.Content className="min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card">
                  <ul className="flex flex-col gap-0.5">
                    {group.items.filter(isNavItemVisible).map((item) => (
                      <li key={item.label}>
                        <NavMenuLink
                          item={item}
                          count={countFor(item)}
                          isActive={isActive(item)}
                          emBarra={false}
                        />
                      </li>
                    ))}
                  </ul>
                </NavigationMenu.Content>
              </NavigationMenu.Item>
            );
          })}
        </NavigationMenu.List>
      </div>

      {/*
       * Defeito 2: "Administração" ganha uma List PRÓPRIA, IRMÃ do invólucro que rola acima —
       * decisão do dono é que ela fique separada, não só "por último na mesma fileira". Fora
       * do invólucro, ela não compete por espaço com NAV_TOP/NAV_GROUPS: o `flex-1` do
       * invólucro consome sozinho todo o espaço sobrando e empurra esta List, sozinha, contra a
       * borda direita do Root — `ml-auto` aqui é redundante com o `flex-1` do vizinho, mas fica
       * como segunda garantia caso o invólucro algum dia deixe de crescer. `border-l` torna a
       * separação visível, como pedido.
       */}
      <NavigationMenu.List className="ml-auto flex flex-shrink-0 items-center border-l border-nav-border pl-2">
        <NavigationMenu.Item>
          <NavMenuLink item={NAV_ADMIN} isActive={pathname.startsWith("/app/admin")} emBarra />
        </NavigationMenu.Item>
      </NavigationMenu.List>

      <NavigationMenu.Viewport className="absolute top-full z-50" style={{ left: viewportLeft }} />
    </NavigationMenu.Root>
  );
}
