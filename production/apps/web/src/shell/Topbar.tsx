import { DropdownMenu } from "radix-ui";
import { ShineBorder } from "design-system";
import { BellIcon, CopilotIcon, HelpIcon, MoonIcon, PlusIcon, SearchIcon, SunIcon } from "./icons";
import type { Theme } from "./theme";

export interface TopbarProps {
  pageTitle: string;
  onOpenSearch: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenCopilot: () => void;
  copilotOpen: boolean;
  copilotPending: boolean;
}

const NOTIFICATIONS = [
  { text: "Carlos Mendes respondeu sobre a proposta v3.", time: "há 12 min" },
  { text: "Aprovação pendente: atualização da Atlas Engenharia.", time: "há 10 min" },
  { text: "Sincronização do Google Workspace concluída.", time: "há 1 h" },
];

const CREATE_ITEMS = ["Empresa", "Oportunidade", "Tarefa", "Nota"];

export function Topbar({ pageTitle, onOpenSearch, theme, onToggleTheme, onOpenCopilot, copilotOpen, copilotPending }: TopbarProps) {
  return (
    <div className="flex h-14 flex-shrink-0 items-center gap-2 border-b border-border bg-surface px-2 md:gap-3 md:px-4">
      <span className="min-w-0 flex-shrink truncate font-sans text-[13px] font-semibold text-text">{pageTitle}</span>

      <button
        type="button"
        onClick={onOpenSearch}
        aria-label="Buscar ou executar um comando"
        className="flex h-8 min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden rounded-md border border-border bg-neutral-50 px-3 font-sans text-[13px] text-text-muted hover:bg-neutral-100 md:max-w-[360px] md:justify-start"
      >
        <SearchIcon className="flex-shrink-0" />
        <span className="hidden flex-1 truncate whitespace-nowrap text-left md:inline">Buscar ou executar um comando…</span>
        <span className="hidden flex-shrink-0 rounded border border-border px-1.5 py-0.5 text-[11px] md:inline">⌘K</span>
      </button>

      <div className="ml-auto flex flex-shrink-0 items-center gap-1 md:gap-2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="flex h-[34px] items-center gap-1.5 rounded-ds border border-transparent bg-accent px-2.5 font-sans text-[13px] font-semibold text-accent-contrast hover:bg-accent-hover md:px-3.5"
            >
              <PlusIcon style={{ stroke: "var(--accent-contrast)" }} />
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
                  className="cursor-pointer rounded-md px-2.5 py-2 font-sans text-[13px] text-text outline-none data-[highlighted]:bg-mist data-[highlighted]:text-accent"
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

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Notificações"
              className="relative flex h-8 w-8 items-center justify-center rounded-md text-text-muted hover:bg-neutral-100"
            >
              <BellIcon />
              <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              className="z-50 w-[300px] rounded-lg border border-border bg-surface p-1.5 shadow-ds-card"
            >
              <div className="px-2.5 py-1.5 font-sans text-[12px] font-semibold text-text">Notificações</div>
              {NOTIFICATIONS.map((notification) => (
                <div key={notification.text} className="flex gap-2 rounded-md px-2.5 py-2">
                  <div className="flex flex-col">
                    <span className="font-sans text-[12.5px] text-text">{notification.text}</span>
                    <span className="font-sans text-[11px] text-text-muted">{notification.time}</span>
                  </div>
                </div>
              ))}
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
      </div>
    </div>
  );
}
