import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ShellDataContext } from "./ShellDataContext.js";
import { Dialog as RadixDialog, DropdownMenu, NavigationMenu } from "radix-ui";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { oportunidadeParaGanhar, rotaDoAviso } from "./rotaDoAviso.js";
import { ShineBorder } from "./ShineBorder.js";
import { signOut } from "../auth/sessao.js";
import { limparMemoriaDaSessao } from "./limparMemoriaDaSessao.js";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationDto,
} from "../api/notifications.js";
import { ALL_NAV_ITEMS, NAV_ADMIN, NAV_GROUPS, NAV_TOP, type NavItem } from "./nav.js";
import {
  BellIcon,
  ChevronDownIcon,
  CopilotIcon,
  HelpIcon,
  MoonIcon,
  MoreIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
} from "./icons";
import type { Theme } from "./theme";
import {
  podeAtribuirSemDono,
  temCapacidade,
  type NavCounts,
  type ShellUser,
} from "./useSession.js";
import { primeiraRotaDeAdministracao } from "../pages/admin/acesso.js";
import logo from "../assets/logo-lockup-dark.png";
import logoIcon from "../assets/logo-icon.png";
import { NavDrawer } from "./NavDrawer.js";
import { ajudaDaTela } from "./manual.js";
import { CREATE_ITEMS, CriarPelaBarra, type ItemDeCriacao } from "./CriarPelaBarra.js";
import { useEscritaBloqueada } from "../shared/licenca.js";

export interface AppBarProps {
  navCounts: NavCounts;
  /** Mesmo gate que existia em `TopNavProps.presalesConfigured` (Fase 3 do doc 14, escopo 4,
   * D21) — `TopNav.tsx` foi aposentado na Fase 4 (etapa C1, 12/10/2026), histórico no git. */
  presalesConfigured: boolean;
  onOpenSearch: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenCopilot: () => void;
  copilotOpen: boolean;
  copilotPending: boolean;
  user: ShellUser | null;
}

const NOTIFICATION_POLL_INTERVAL_MS = 20_000;

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `há ${days} d`;
}

// Idêntica à `initials` de `Topbar.tsx` — inicial do primeiro nome + inicial do último.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase();
}

/**
 * Cópia literal de `estaAtivo` que existia em `TopNav.tsx` — ver o comentário que havia lá
 * (doc 14 Fase 5): item ativo por PATH+ABA, não só por path. `TopNav.tsx` e `Topbar.tsx` foram
 * aposentados na Fase 4 (etapa C1, 12/10/2026) — a lógica continuou duplicada aqui, não
 * extraída para um módulo compartilhado, e o histórico dos dois arquivos fica no git.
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

/** Cópia literal de `NavMenuLink` que existia em `TopNav.tsx` (aposentado na Fase 4, etapa
 * C1, 12/10/2026, histórico no git) — a barra unificada é sempre escura, então só o par
 * `emBarra` sobrevive aqui (o painel suspenso continua claro). */
function NavMenuLink({
  item,
  count,
  isActive,
  emBarra,
}: {
  item: NavItem;
  count?: number;
  isActive: boolean;
  emBarra: boolean;
}) {
  const Icon = item.icon;
  const navigate = useNavigate();
  const href = item.tab ? `${item.path}?tab=${item.tab}` : item.path;
  const classesDoItem = emBarra
    ? "flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-sm text-nav-text-muted transition-colors hover:bg-nav-hover-bg hover:text-nav-text data-[active]:bg-nav-active-bg data-[active]:font-semibold data-[active]:text-nav-active-text"
    : "flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-sm text-text-soft transition-colors hover:bg-neutral-100 hover:text-text data-[active]:bg-mist data-[active]:font-semibold data-[active]:text-accent";
  const classesDoContador = emBarra
    ? "rounded-full bg-nav-hover-bg px-1.5 py-0.5 type-badge text-nav-text"
    : "rounded-full bg-neutral-100 px-1.5 py-0.5 type-badge text-text-muted";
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
 * Ícone de hambúrguer — mesma anatomia dos ícones de `icons.tsx` (viewBox 16x16, className
 * "icon", que `styles.css` já define com stroke/fill por `currentColor`), mas local: só a
 * gaveta de navegação (abaixo de 1520px, decisão do dono 12/10/2026) o usa.
 */
function MenuIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="icon">
      <path d="M2 4.5h12M2 8h12M2 11.5h12" />
    </svg>
  );
}

/**
 * Barra única de 56px, SOMENTE MENU (decisão do dono, 11/10/2026, terceira tentativa — as
 * duas anteriores, barra única com tudo dentro e duas barras empilhadas, foram recusadas):
 * *"Topbar deve ficar somente com menu. As informações de tabela ou kamban devem ficar
 * dentro da tela e não no topbar"*. É o que o produto-alvo (PreSales) já faz — a barra de
 * topo dele é só navegação, cada tela monta o próprio cabeçalho inline.
 *
 * Substitui a dupla `<TopNav/><Topbar/>` no MESMO ponto da árvore em `AppShellLayout.tsx` —
 * filho do `PageChromeProvider`, irmão do `<main><Outlet/></main>`. `TopNav.tsx` e
 * `Topbar.tsx` foram aposentados na Fase 4 (etapa C1, 12/10/2026): esta peça já duplicava a
 * lógica deles em vez de importá-la, o que permitiu apagar os dois sem tocar aqui; o
 * histórico dos dois arquivos velhos fica no git.
 *
 * Ordem na barra, da esquerda para a direita: logo (36px) · 7 itens de navegação com
 * submenu · Administração · (`ml-auto`) · Criar · lupa · copiloto · notificações · tema ·
 * ajuda · nome/e-mail do usuário + avatar. Título da página e ações da tela SAÍRAM daqui —
 * ver `PageHeader` em `AppShellLayout.tsx`: são da tela, não da navegação, e é lá que o
 * produto-alvo também os põe. `h-14` fixo: tudo que não pode encolher leva
 * `flex-shrink-0`/`shrink-0`, o que pode leva `min-w-0` + `truncate`.
 *
 * Título e ações saindo da barra devolveram ~505px (235 do título + 270 das ações). Dois
 * ajustes voltam ao estado anterior à Fase de 1850px: o padding dos itens de navegação volta
 * de `px-1.5` para `px-2.5` (valor original, mais confortável), e o bloco do usuário volta a
 * mostrar nome e e-mail ao lado do avatar — igual a `Topbar.tsx` — em vez de só o avatar. A
 * busca continua só a lupa: foi escolha explícita do dono, não falta de espaço.
 *
 * Fase 5 (feedbacks do dono 12/10): 4 defeitos medidos pelo master no navegador. (1) a barra
 * larga só cabia inteira a partir de ~1680px — o corte para a gaveta (`NavDrawer.tsx`) era
 * `xl` (1280px), expondo-a quebrada de 1280 a 1679; agora o corte é 1520px, e de 1520 a
 * 1699 a barra fica numa faixa COMPACTA (nome/e-mail do usuário e texto do botão "Criar"
 * somem, só o avatar e o ícone ficam — `min-[1520px]:max-[1699px]:`), voltando ao normal a
 * partir de 1700. (2) abaixo de 480px o "Menu do usuário" ficava fora da janela — a marca
 * virou só o símbolo (`logo-icon.png`) e o botão de tema foi para o menu do usuário, ambos
 * só até 480px. (3) fechar a gaveta por Esc não devolvia o foco ao botão que abriu — ver
 * `onCloseAutoFocus` em `NavDrawer.tsx`. (4) CONTRATO 1B-C5, 12/10: na faixa 1520–1699 a
 * navegação ainda se sobrepunha. Causa: o bloco de nome/e-mail do usuário combinava `sm:flex`
 * com `min-[1520px]:max-[1699px]:hidden` no MESMO elemento — o Tailwind gera a regra do
 * intervalo ANTES da `sm:flex` no CSS final, e quem vem depois vence a cascata; o bloco
 * ficava visível (reservando ~224px vazios) exatamente onde devia estar escondido, sobrando
 * só 663px para uma navegação que precisa de 787px. Troquei por `sm:max-[1519px]:flex
 * min-[1700px]:flex`: cada variante só LIGA o `flex` na janela certa, nenhuma precisa desligar
 * o que a outra ligou, e a ordem de geração do Tailwind deixa de importar. Devolvidos os
 * 224px, a navegação recebe `min-w-max flex-shrink-0` (nunca mais encolhe/corta) — ver o
 * comentário no wrapper da lista.
 */
export function AppBar({
  navCounts,
  presalesConfigured,
  onOpenSearch,
  theme,
  onToggleTheme,
  onOpenCopilot,
  copilotOpen,
  copilotPending,
  user,
}: AppBarProps) {
  const [criando, setCriando] = useState<ItemDeCriacao | null>(null);
  const escrita = useEscritaBloqueada();
  const semNome = useContext(ShellDataContext)?.indisponivel
    ? "Sessão não carregada"
    : "Carregando…";
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const searchTab = useRouterState({
    select: (state) => (state.location.search as { tab?: string }).tab,
  });

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const timerRef = useRef<number | null>(null);
  // U-CRMB-18 (QA F3, 09/11/2026, CMCRM-045): os dois gatilhos "Ajuda" (botao da barra e
  // item do menu do usuario) nao tinham destino -- este painel minimo e o conteudo real.
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    function poll() {
      listNotifications()
        .then((result) => {
          if (!cancelled) setNotifications(result);
        })
        .catch(() => undefined);
    }
    poll();
    timerRef.current = window.setInterval(poll, NOTIFICATION_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.readAt).length;

  function handleNotificationClick(notification: NotificationDto) {
    // HML87: o aviso de aceite (`?ganhar=1`) só sai de "não lido" quando o ganho for confirmado
    // (o servidor marca em `moveStage`) ou por "Marcar como lido". Abrir o diálogo e cancelar
    // com Esc não pode esconder o botão "Marcar como ganha".
    const pedeGanho = oportunidadeParaGanhar(notification.route) !== null;
    if (!notification.readAt && !pedeGanho) {
      setNotifications((current) =>
        current.map((n) =>
          n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      );
      markNotificationRead(notification.id).catch(() => undefined);
    }
    // CRM-ENT: o aviso da proposta leva à aba (`?tab=propostas`); o roteador quer a query em
    // `search`, não colada no caminho.
    const rota = rotaDoAviso(notification.route);
    const [caminho = rota, consulta] = rota.split("?");
    void navigate(
      consulta
        ? { to: caminho, search: Object.fromEntries(new URLSearchParams(consulta)) }
        : { to: caminho },
    );
  }

  // CRM-VIDEO5 (D10a): dispensar sem abrir a tela — um aviso, ou todos. Vale para todo perfil
  // (a rota de leitura só mexe nos avisos do próprio usuário). Otimista, como o clique no aviso.
  function marcarComoLido(notification: NotificationDto) {
    if (notification.readAt) return;
    setNotifications((current) =>
      current.map((n) =>
        n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    markNotificationRead(notification.id).catch(() => undefined);
  }

  function marcarTodosComoLidos() {
    const agora = new Date().toISOString();
    setNotifications((current) => current.map((n) => (n.readAt ? n : { ...n, readAt: agora })));
    markAllNotificationsRead().catch(() => undefined);
  }

  const isNavItemVisible = (item: NavItem) =>
    (!item.requiresPresales || presalesConfigured) &&
    (!item.requiresAtribuirSemDono || podeAtribuirSemDono(user));

  // CRM-F (G-01): "Administração" só existe para quem abre alguma página dela, e leva à primeira
  // que ABRE (o destino fixo `system-health` é do administrador).
  const destinoDaAdministracao = primeiraRotaDeAdministracao(user);
  const navAdmin = destinoDaAdministracao ? { ...NAV_ADMIN, path: destinoDaAdministracao } : null;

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

  // Cópia literal do alinhamento do painel suspenso de `TopNav.tsx` (Defeito 3, medido no
  // navegador a 1850px, 29/09): o Viewport nasce em `left:0` do Root se não for guiado — a
  // posição do TRIGGER que abriu é lida do DOM e vertida em `viewportLeft`.
  const rootRef = useRef<HTMLElement | null>(null);
  const triggersRef = useRef(new Map<string, HTMLButtonElement>());
  const [openValue, setOpenValue] = useState("");
  const [viewportLeft, setViewportLeft] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Fase 5 item c: o botão não é um `Dialog.Trigger` do Radix (mora num componente, a
  // gaveta mora noutro) -- sem isso o Radix não sabe para onde devolver o foco ao fechar.
  const abrirMenuButtonRef = useRef<HTMLButtonElement | null>(null);

  // O menu abre com o ponteiro; o clique que vem depois não pode fechá-lo. Guarda o grupo cujo
  // menu já recebeu clique: só o clique seguinte nele (ou o segundo Enter) fecha.
  const clicadoRef = useRef("");

  function abrirEAlinhar(valor: string) {
    if (valor !== clicadoRef.current) clicadoRef.current = "";
    setOpenValue(valor);
    const trigger = triggersRef.current.get(valor);
    const root = rootRef.current;
    if (!valor || !trigger || !root) return;
    const larguraPainel = 220;
    const rectTrigger = trigger.getBoundingClientRect();
    const rectRoot = root.getBoundingClientRect();
    const esquerdaDesejada = rectTrigger.left - rectRoot.left;
    const esquerdaMaxima = rectRoot.width - larguraPainel - 8;
    setViewportLeft(Math.max(0, Math.min(esquerdaDesejada, esquerdaMaxima)));
  }

  return (
    <div className="flex h-14 flex-shrink-0 items-center gap-1.5 border-b border-nav-border bg-nav-bg px-1.5 min-[480px]:gap-2 min-[480px]:px-2 min-[1520px]:max-[1699px]:gap-2 min-[1520px]:max-[1699px]:px-2 md:gap-3 md:px-4">
      {/*
       * Abaixo de 480px (Fase 5 item b, defeito medido a 375/414: "Menu do usuário" cortado
       * fora da janela) a marca vira só o símbolo — mesmo PNG que `SetupLayout.tsx` já usa
       * fora do shell. A partir de 480px volta o lockup completo (texto + símbolo).
       */}
      <img
        src={logoIcon}
        alt="CMCRM"
        className="h-9 w-auto shrink-0 object-contain min-[480px]:hidden"
      />
      <img
        src={logo}
        alt="CMCRM"
        className="hidden h-9 w-auto max-w-[210px] shrink-0 object-contain min-[480px]:block"
      />

      <button
        ref={abrirMenuButtonRef}
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-label="Abrir menu"
        className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text min-[1520px]:hidden"
      >
        <MenuIcon />
      </button>

      <NavigationMenu.Root
        ref={rootRef}
        aria-label="Navegação principal"
        className="relative hidden min-w-0 shrink items-center min-[1520px]:flex"
        value={openValue}
        onValueChange={abrirEAlinhar}
      >
        {/* min-w-max + flex-shrink-0 (CONTRATO 1B-C5, 12/10): a lista NUNCA encolhe nem
         * corta -- antes era min-w-0 + overflow-hidden (cortava se nao coubesse), mas o corte
         * só existia porque o bloco do usuário, abaixo, reservava ~224px por engano (ver o
         * comentário dele). Sem esse vazamento a navegação cabe inteira; quem cede eventual
         * espaço que falte é a margem antes do bloco da direita, nunca a navegação. */}
        <div className="min-w-max flex-shrink-0" onScroll={() => setOpenValue("")}>
          <NavigationMenu.List className="flex w-max items-center gap-0">
            {visibleNavTop.map((item) => (
              <NavigationMenu.Item key={item.label} className="flex-shrink-0">
                <NavMenuLink item={item} count={countFor(item)} isActive={isActive(item)} emBarra />
              </NavigationMenu.Item>
            ))}

            {NAV_GROUPS.map((group) => {
              const valorDoGrupo = group.title ?? "";
              // A página atual pode estar dentro do menu fechado: o grupo é que a mostra.
              const grupoAtual = group.items.filter(isNavItemVisible).some(isActive);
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
                    onClick={(event) => {
                      if (openValue === valorDoGrupo && clicadoRef.current !== valorDoGrupo)
                        event.preventDefault();
                      clicadoRef.current = valorDoGrupo;
                    }}
                    aria-current={grupoAtual ? "true" : undefined}
                    className="group flex h-9 items-center gap-1 rounded-md px-2.5 font-sans text-sm text-nav-text-muted transition-colors hover:bg-nav-hover-bg hover:text-nav-text data-[state=open]:bg-nav-hover-bg data-[state=open]:text-nav-text aria-[current]:bg-nav-active-bg aria-[current]:font-semibold aria-[current]:text-nav-active-text"
                  >
                    {group.title}
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="transition-transform group-data-[state=open]:rotate-180"
                    />
                  </NavigationMenu.Trigger>
                  <NavigationMenu.Content className="min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-sm">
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

        {navAdmin ? (
          <NavigationMenu.List className="flex flex-shrink-0 items-center border-l border-nav-border pl-2">
            <NavigationMenu.Item>
              <NavMenuLink item={navAdmin} isActive={pathname.startsWith("/app/admin")} emBarra />
            </NavigationMenu.Item>
          </NavigationMenu.List>
        ) : null}

        <NavigationMenu.Viewport
          className="absolute top-full z-50"
          style={{ left: viewportLeft }}
        />
      </NavigationMenu.Root>

      <div className="ml-auto flex flex-shrink-0 items-center gap-1 md:gap-2">
        {temCapacidade(user, "business.write") ? (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Criar"
                className="flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover md:px-3.5 min-[1520px]:max-[1699px]:px-2.5"
              >
                <PlusIcon style={{ stroke: "var(--brand-action-contrast)" }} />
                {/* Faixa compacta 1520-1699 (Fase 5 item a): só ícone, como a lupa -- o texto
                 * volta a partir de 1700px, igual abaixo de 1520 (a gaveta cobre o espaço). */}
                <span className="hidden md:inline min-[1520px]:max-[1699px]:hidden">Criar</span>
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                className="z-50 min-w-[180px] rounded-lg border border-border bg-surface p-1.5 shadow-sm"
              >
                {CREATE_ITEMS.map((label) => (
                  <DropdownMenu.Item
                    key={label}
                    disabled={escrita.desabilitado}
                    title={escrita.dica}
                    onSelect={() => setCriando(label)}
                    className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-sm text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                  >
                    {label}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
        <CriarPelaBarra item={criando} onFechar={() => setCriando(null)} />

        {/*
         * Busca (decisão do dono, 11/10): o campo de 360px com texto e ⌘K vira só o ícone
         * da lupa — o atalho Ctrl+K/⌘K (`AppShellLayout.tsx`) passa a ser a função
         * principal de abrir a busca, o clique no ícone é a alternativa visível.
         */}
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Buscar ou executar um comando"
          title="Buscar ou executar um comando (⌘K)"
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text"
        >
          <SearchIcon />
        </button>

        <button
          type="button"
          onClick={onOpenCopilot}
          aria-label={copilotPending ? "Abrir copiloto — aguardando resposta" : "Abrir copiloto"}
          aria-pressed={copilotOpen}
          className="relative flex h-8 w-8 items-center justify-center rounded-full text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text"
        >
          <ShineBorder shineColor="var(--accent)" borderWidth={1.5} duration={8} />
          <CopilotIcon className="relative z-10" />
          {copilotPending ? (
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 z-10 h-1.5 w-1.5 animate-pulse rounded-full border border-nav-bg bg-warning"
            />
          ) : null}
        </button>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={
                unreadCount > 0 ? `Notificações — ${unreadCount} não lida(s)` : "Notificações"
              }
              className="relative flex h-8 w-8 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text"
            >
              <BellIcon />
              {unreadCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger"
                />
              ) : null}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              className="z-50 max-h-[360px] w-[320px] overflow-y-auto rounded-lg border border-border bg-surface p-1.5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <span className="type-card-title text-text">Notificações</span>
                {unreadCount > 0 ? (
                  <DropdownMenu.Item
                    onSelect={(event) => {
                      event.preventDefault();
                      marcarTodosComoLidos();
                    }}
                    className="cursor-pointer rounded-md px-1.5 py-0.5 font-sans text-xs text-accent outline-none data-[highlighted]:bg-mist"
                  >
                    Marcar todos como lidos
                  </DropdownMenu.Item>
                ) : null}
              </div>
              {notifications.length === 0 ? (
                <p className="px-2.5 py-3 font-sans text-xs text-text-soft">Nenhuma notificação.</p>
              ) : (
                notifications.map((notification) => (
                  <div key={notification.id} className="flex items-start gap-1">
                    <DropdownMenu.Item
                      onSelect={() => handleNotificationClick(notification)}
                      className="flex min-w-0 flex-1 cursor-pointer gap-2 rounded-md px-2.5 py-2 outline-none data-[highlighted]:bg-mist"
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full ${notification.readAt ? "bg-transparent" : "bg-accent"}`}
                      />
                      <div className="flex min-w-0 flex-col">
                        <span
                          className={`font-sans text-xs ${notification.readAt ? "text-text-muted" : "text-text"}`}
                        >
                          {notification.title}
                        </span>
                        {notification.body ? (
                          <span className="break-words font-sans text-xs text-text-muted">
                            {notification.body}
                          </span>
                        ) : null}
                        <span className="font-sans text-xs text-text-muted">
                          {timeAgo(notification.createdAt)}
                        </span>
                      </div>
                    </DropdownMenu.Item>
                    {oportunidadeParaGanhar(notification.route) &&
                    temCapacidade(user, "business.write") ? (
                      // CMPCP item 3: aceite do cliente. Um clique abre a oportunidade já com o
                      // diálogo de ganho; o ganho só acontece quando o vendedor confirma lá.
                      // O próprio item do menu (role=menuitem): setas navegam, Enter/Espaço acionam.
                      // Um <button> dentro de Item asChild ficava com tabindex=-1, fora do alcance do teclado.
                      <DropdownMenu.Item
                        aria-label={`Marcar como ganha: ${notification.title}`}
                        onSelect={() => handleNotificationClick(notification)}
                        className="mt-1.5 flex-shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 font-sans text-xs text-accent outline-none data-[highlighted]:bg-mist"
                      >
                        Marcar como ganha
                      </DropdownMenu.Item>
                    ) : null}
                    {notification.readAt ? null : (
                      <DropdownMenu.Item
                        aria-label={`Marcar como lido: ${notification.title}`}
                        title="Marcar como lido"
                        onSelect={(event) => {
                          event.preventDefault();
                          marcarComoLido(notification);
                        }}
                        className="mt-1.5 flex-shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 font-sans text-xs text-accent outline-none data-[highlighted]:bg-mist"
                      >
                        Marcar como lido
                      </DropdownMenu.Item>
                    )}
                  </div>
                ))
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Alternar tema claro/escuro"
          title="Alternar tema claro/escuro"
          className="hidden h-8 w-8 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text min-[480px]:flex"
        >
          {theme === "light" ? <SunIcon /> : <MoonIcon />}
        </button>

        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          aria-label="Ajuda"
          title="Ajuda"
          className="hidden h-8 w-8 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text md:flex"
        >
          <HelpIcon />
        </button>

        {/*
         * Bloco do usuário (decisão do dono, 11/10): volta a mostrar nome e e-mail ao lado do
         * avatar, igual a `Topbar.tsx` — o corte para só avatar existia para caber o título e
         * as ações da tela nesta barra, e os dois saíram. O avatar deixa de ser o trigger do
         * menu (não há mais espaço sobrando para clicar só nele); o trigger agora é o botão de
         * reticências, igual à peça original.
         */}
        <div className="ml-1 flex flex-shrink-0 items-center gap-2 border-l border-nav-border pl-2 md:pl-3">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-mist type-badge text-accent">
            {user ? initials(user.name) : "…"}
          </div>
          {/* CONTRATO 1B-C5, 12/10: cada variante só LIGA o flex na janela em que o bloco
           * deve aparecer (640-1519 e 1700+) -- nenhuma precisa desligar o que outra ligou,
           * então a ordem em que o Tailwind gera as regras no CSS final deixa de decidir quem
           * vence a cascata. A forma antiga (`sm:flex` + `min-[1520px]:max-[1699px]:hidden` no
           * mesmo elemento) perdia essa corrida: o Tailwind emite a regra do intervalo ANTES
           * da `sm:flex`, e a `sm:flex` (que vem depois) vencia -- o bloco ficava visível e
           * reservava ~224px na faixa compacta, exatamente o que faltava à navegação. */}
          <div className="hidden min-w-0 flex-col sm:max-[1519px]:flex min-[1700px]:flex">
            <span className="truncate type-body font-semibold text-nav-text">
              {user?.name ?? semNome}
            </span>
            <span className="truncate font-sans text-xs text-nav-text-muted">
              {user?.email ?? ""}
            </span>
          </div>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Menu do usuário"
                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text"
              >
                <MoreIcon />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                className="z-50 min-w-[220px] rounded-lg border border-border bg-surface p-1.5 shadow-sm"
              >
                <div className="flex min-w-0 flex-col px-2.5 py-2 sm:hidden">
                  <span className="truncate type-body font-semibold text-text">
                    {user?.name ?? semNome}
                  </span>
                  <span className="truncate font-sans text-xs text-text-muted">
                    {user?.email ?? ""}
                  </span>
                </div>
                <DropdownMenu.Item
                  onSelect={() => {
                    void navigate({ to: "/app/my-account" });
                  }}
                  className="cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  Minha conta
                </DropdownMenu.Item>
                {/* CMCRM-044: a tela `/senha` (`TrocaDeSenhaPage`) sempre existiu e funcionava
                 * (204) — foi escrita para primeiro acesso/redefinição, mas nenhum menu
                 * apontava para ela, então não havia caminho pela UI para a troca VOLUNTÁRIA. */}
                <DropdownMenu.Item
                  onSelect={() => {
                    void navigate({ to: "/senha" });
                  }}
                  className="cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  Trocar senha
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => setHelpOpen(true)}
                  className="cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  Ajuda
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  asChild
                  className="block cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  <a
                    href={ajudaDaTela(pathname, presalesConfigured)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ajuda desta tela
                  </a>
                </DropdownMenu.Item>
                {/* Só existe abaixo de 480px (Fase 5 item b): ali o botão de tema some da
                 * barra por falta de espaço, e este item é o único outro caminho até ele. */}
                <DropdownMenu.Item
                  onSelect={onToggleTheme}
                  className="cursor-pointer rounded-md px-2.5 py-2 type-body text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent min-[480px]:hidden"
                >
                  Alternar tema claro/escuro
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  onSelect={() => {
                    // Não espera o servidor: a tela sai já e os dois avisos seguem em paralelo,
                    // sem recarregar a página (recarregar cortaria o segundo).
                    void signOut();
                    limparMemoriaDaSessao();
                    void navigate({ to: "/login", replace: true });
                  }}
                  className="cursor-pointer rounded-md px-2.5 py-2 type-body text-danger outline-none data-[highlighted]:bg-danger-bg"
                >
                  Sair
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      <RadixDialog.Root open={helpOpen} onOpenChange={setHelpOpen}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
            <RadixDialog.Content
              role="dialog"
              aria-modal="true"
              className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[420px] flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none"
            >
              <div className="flex items-start justify-between gap-3">
                <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
                  Ajuda
                </RadixDialog.Title>
                <RadixDialog.Close
                  aria-label="Fechar"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text"
                >
                  &times;
                </RadixDialog.Close>
              </div>
              <div className="flex flex-col gap-2 font-sans type-aux text-text-soft">
                <p>
                  Use a busca (botão de lupa ou <span className="font-mono">⌘K</span>) para
                  encontrar empresas, pessoas, oportunidades, leads ou um comando por nome.
                </p>
                <p>
                  Em dúvida sobre uma tela específica, fale com o administrador da sua organização —
                  ele conhece as regras configuradas para a sua equipe.
                </p>
              </div>
            </RadixDialog.Content>
          </div>
        </RadixDialog.Portal>
      </RadixDialog.Root>

      <NavDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        triggerRef={abrirMenuButtonRef}
        navTop={visibleNavTop}
        navGroups={NAV_GROUPS}
        navAdmin={navAdmin}
        isNavItemVisible={isNavItemVisible}
        isActive={isActive}
        navAdminIsActive={pathname.startsWith("/app/admin")}
        countFor={countFor}
      />
    </div>
  );
}
