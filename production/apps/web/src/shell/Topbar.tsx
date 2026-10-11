import { useEffect, useRef, useState } from "react";
import { DropdownMenu } from "radix-ui";
import { useNavigate } from "@tanstack/react-router";
import { ShineBorder } from "design-system";
import { signOut } from "../auth/sessao.js";
import {
  listNotifications,
  markNotificationRead,
  type NotificationDto,
} from "../api/notifications.js";
import {
  BellIcon,
  CopilotIcon,
  HelpIcon,
  MoonIcon,
  MoreIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
} from "./icons";
import { usePageChromeValue } from "./PageChromeContext.js";
import type { Theme } from "./theme";
import type { ShellUser } from "./useSession.js";

export interface TopbarProps {
  pageTitle: string;
  onOpenSearch: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenCopilot: () => void;
  copilotOpen: boolean;
  copilotPending: boolean;
  /** Tarefa B2: rodapé de usuário migrado de `Sidebar.tsx` (antiga `RodapeDoUsuario`) — a
   * barra lateral saiu, mas o menu da conta continua precisando de quem está logado. */
  user: ShellUser | null;
}

const CREATE_ITEMS = ["Empresa", "Oportunidade", "Tarefa", "Nota"];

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

// Idêntica à `initials` que vivia em `Sidebar.tsx` — mesma regra (inicial do primeiro
// nome + inicial do último), só mudou de arquivo junto com `RodapeDoUsuario`.
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase();
}

export function Topbar({
  pageTitle,
  onOpenSearch,
  theme,
  onToggleTheme,
  onOpenCopilot,
  copilotOpen,
  copilotPending,
  user,
}: TopbarProps) {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const timerRef = useRef<number | null>(null);
  const { subtitle, actions } = usePageChromeValue();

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
    if (!notification.readAt) {
      setNotifications((current) =>
        current.map((n) =>
          n.id === notification.id ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      );
      markNotificationRead(notification.id).catch(() => undefined);
    }
    void navigate({ to: notification.route });
  }

  return (
    <div className="flex h-14 flex-shrink-0 items-center gap-2 border-b border-border bg-surface px-2 md:gap-3 md:px-4">
      <div className="flex min-w-0 flex-shrink items-baseline gap-1.5 overflow-hidden">
        <h1 className="flex-shrink-0 font-sans text-base font-semibold text-text">{pageTitle}</h1>
        {subtitle ? (
          <>
            <span aria-hidden="true" className="flex-shrink-0 text-text-muted">
              ·
            </span>
            <span className="min-w-0 truncate font-sans text-sm text-text-soft">{subtitle}</span>
          </>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Buscar ou executar um comando"
        className="flex h-[38px] min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden rounded-lg border border-border bg-neutral-50 px-3 font-sans text-sm text-text-muted hover:bg-neutral-100 md:max-w-[360px] md:justify-start"
      >
        <SearchIcon className="flex-shrink-0" />
        <span className="hidden flex-1 truncate whitespace-nowrap text-left md:inline">
          Buscar ou executar um comando…
        </span>
        <span className="hidden flex-shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] font-mono uppercase tracking-[0.05em] md:inline">
          ⌘K
        </span>
      </button>

      <div className="ml-auto flex flex-shrink-0 items-center gap-1 md:gap-2">
        {actions ? (
          <div className="flex flex-shrink-0 items-center gap-2 border-r border-border pr-1.5 md:pr-2.5">
            {actions}
          </div>
        ) : null}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              /*
               * doc 19 Fase 7: abaixo de `md` o rótulo "Criar" some (`hidden md:inline`) e
               * sobra um ícone — o botão ficava SEM nome acessível nenhum. Medido pelo
               * axe-core (`button-name`, critical) em 36 das 120 medições, todas em 360px:
               * é a violação mais repetida do produto, e ela só existe em telefone.
               */
              aria-label="Criar"
              className="flex h-10 items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-2.5 font-sans text-sm font-semibold text-brand-action-contrast hover:bg-brand-action-hover shadow-sm md:px-3.5"
            >
              <PlusIcon style={{ stroke: "var(--brand-action-contrast)" }} />
              <span className="hidden md:inline">Criar</span>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              className="z-50 min-w-[180px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card"
            >
              {CREATE_ITEMS.map((label) => (
                <DropdownMenu.Item
                  key={label}
                  className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-sm text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
                >
                  {label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/*
         * Copiloto (Fase 20, doc 12) — achado real de UX (correção pós-fase, a pedido do
         * proprietário do produto): um botão flutuante fixo no canto inferior direito
         * inevitavelmente colide com conteúdo real de página em alturas de viewport comuns
         * (achado confirmado por varredura automatizada — ex. `/app/admin/organization`,
         * `/app/admin/integrations`). Movido para dentro do Topbar, ao lado do sino — vive
         * no fluxo normal da página, nunca sobrepõe nada. `ShineBorder` real (mesmo
         * componente do Kanban de Oportunidades, `OpportunitiesPage.tsx`) marca o ícone
         * como assistente de IA, cor via `--accent` (nunca inventada).
         */}
        <button
          type="button"
          onClick={onOpenCopilot}
          aria-label={copilotPending ? "Abrir copiloto — aguardando resposta" : "Abrir copiloto"}
          aria-pressed={copilotOpen}
          className="relative flex h-8 w-8 items-center justify-center rounded-full text-text-muted hover:bg-neutral-100"
        >
          <ShineBorder shineColor="var(--accent)" borderWidth={1.5} duration={8} />
          <CopilotIcon className="relative z-10" />
          {copilotPending ? (
            <span
              aria-hidden="true"
              className="absolute right-0.5 top-0.5 z-10 h-1.5 w-1.5 animate-pulse rounded-full border border-surface bg-warning"
            />
          ) : null}
        </button>

        {/* Fase 21 (doc 12 §3, Tema 8 Parte B) — sino real: `GET /notifications`, substitui `const NOTIFICATIONS = [...]` hardcoded. */}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={
                unreadCount > 0 ? `Notificações — ${unreadCount} não lida(s)` : "Notificações"
              }
              className="relative flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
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
              className="z-50 max-h-[360px] w-[320px] overflow-y-auto rounded-lg border border-border bg-surface p-1.5 shadow-ds-card"
            >
              <div className="px-2.5 py-1.5 font-sans text-[12px] font-semibold text-text">
                Notificações
              </div>
              {notifications.length === 0 ? (
                <p className="px-2.5 py-3 font-sans text-[12.5px] text-text-soft">
                  Nenhuma notificação.
                </p>
              ) : (
                notifications.map((notification) => (
                  <DropdownMenu.Item
                    key={notification.id}
                    onSelect={() => handleNotificationClick(notification)}
                    className="flex cursor-pointer gap-2 rounded-md px-2.5 py-2 outline-none data-[highlighted]:bg-mist"
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full ${notification.readAt ? "bg-transparent" : "bg-accent"}`}
                    />
                    <div className="flex min-w-0 flex-col">
                      <span
                        className={`font-sans text-[12.5px] ${notification.readAt ? "text-text-muted" : "text-text"}`}
                      >
                        {notification.title}
                      </span>
                      {notification.body ? (
                        <span className="truncate font-sans text-[11.5px] text-text-muted">
                          {notification.body}
                        </span>
                      ) : null}
                      <span className="font-sans text-[11px] text-text-muted">
                        {timeAgo(notification.createdAt)}
                      </span>
                    </div>
                  </DropdownMenu.Item>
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
          className="flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
        >
          {theme === "light" ? <SunIcon /> : <MoonIcon />}
        </button>

        <button
          type="button"
          aria-label="Ajuda"
          title="Ajuda"
          className="hidden h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100 md:flex"
        >
          <HelpIcon />
        </button>

        {/*
         * Tarefa B2 (remoção da barra lateral): mesma peça de `Sidebar.tsx` (antiga
         * `RodapeDoUsuario`, Fase 7 do doc 19) — avatar com iniciais, nome/e-mail e o menu da
         * conta —, só movida para cá. Sem o parâmetro `recolhida` de lá: a Topbar não colapsa,
         * então o ramo "não recolhida" (o único que mostrava nome/e-mail e o menu) é o único
         * que sobrevive.
         */}
        <div className="ml-1 flex flex-shrink-0 items-center gap-2 border-l border-border pl-2 md:pl-3">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-mist font-sans text-[12px] font-semibold text-accent">
            {user ? initials(user.name) : "…"}
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-sans text-[13px] font-semibold text-text">
              {user?.name ?? "Carregando…"}
            </span>
            <span className="truncate font-sans text-[11.5px] text-text-muted">
              {user?.email ?? ""}
            </span>
          </div>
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
        </div>
      </div>
    </div>
  );
}
