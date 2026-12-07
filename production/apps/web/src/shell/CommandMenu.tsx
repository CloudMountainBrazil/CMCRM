import { mensagemDeCarregamento } from "../shared/mensagens.js";
import { InlineError } from "../shared/InlineError.js";
import { useEffect, useMemo, useState } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { useNavigate } from "@tanstack/react-router";
import { searchGlobal, type SearchResultDto, type SearchResultType } from "../api/search.js";
import { CreateTaskDialog } from "../pages/tasks/CreateTaskDialog.js";
import { ALL_NAV_ITEMS, type NavItem } from "./nav";
import { podeAtribuirSemDono, type ShellUser } from "./useSession.js";
import { primeiraRotaDeAdministracao } from "../pages/admin/acesso.js";
import {
  CompaniesIcon,
  LeadsIcon,
  OpportunitiesIcon,
  PeopleIcon,
  PlusIcon,
  SearchIcon,
} from "./icons";

export interface CommandMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Quem busca — filtra os destinos que o menu principal esconde (CRM-F). */
  user?: ShellUser | null;
}

const SEARCH_DEBOUNCE_MS = 250;

const RESULT_TYPE_ICON: Record<SearchResultType, typeof CompaniesIcon> = {
  company: CompaniesIcon,
  person: PeopleIcon,
  opportunity: OpportunitiesIcon,
  lead: LeadsIcon,
};

const RESULT_TYPE_LABEL: Record<SearchResultType, string> = {
  company: "Empresa",
  person: "Pessoa",
  opportunity: "Oportunidade",
  lead: "Lead",
};

type MenuEntry =
  | { kind: "nav"; key: string; item: NavItem }
  | { kind: "result"; key: string; item: SearchResultDto };

/**
 * Busca/command menu do topbar (⌘K / Ctrl+K), interação obrigatória do App
 * Shell (doc 05 §9.1: "abrir busca; executar comando"). Portado do padrão
 * `.cmdk-overlay` de `design/app-shell-meu-dia-v1.html`.
 *
 * Doc 14 Fase 7 — ganha um segundo modo além da navegação em memória: enquanto o usuário
 * digita, `GET /search` (debounce ~250ms) traz resultados REAIS de empresas/pessoas/
 * oportunidades/leads, respeitando o mesmo recorte de visibilidade que cada tela normal já
 * aplica (o backend, não este componente, é quem garante isso). Erro de rede/API vira estado
 * vazio honesto — nunca finge resultado. Empresa/oportunidade ganham uma ação rápida inline
 * "Criar tarefa" que reaproveita `CreateTaskDialog` (mesmo formulário da tela de Tarefas, só
 * pré-preenchido), não um formulário duplicado.
 */
export function CommandMenu({ open, onOpenChange, user = null }: CommandMenuProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchResults, setSearchResults] = useState<SearchResultDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const navMatches = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    // CRM-F (G-01/G-02): a busca não oferece o que o menu esconde — "Administração" só a quem abre
    // alguma página dela, "Sem dono" só a quem o servidor deixa atribuir.
    const visiveis = ALL_NAV_ITEMS.filter((item) =>
      item.path.startsWith("/app/admin")
        ? primeiraRotaDeAdministracao(user) !== null
        : !item.requiresAtribuirSemDono || podeAtribuirSemDono(user),
    );
    const unique = Array.from(new Map(visiveis.map((item) => [item.path, item])).values());
    return normalized
      ? unique.filter((item) => item.label.toLowerCase().includes(normalized))
      : unique;
  }, [query, user]);

  const trimmedQuery = query.trim();

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — busca real
   * debounced em 250ms, mesmo motivo de `CompaniesPage.tsx`/`CompanySearchField.tsx`.
   */
  useEffect(() => {
    if (!open) return;
    if (trimmedQuery.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
      setSearchResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      searchGlobal(trimmedQuery)
        .then((results) => {
          if (cancelled) return;
          setSearchResults(results);
          setSearchError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          // Estado vazio honesto: nunca finge resultado quando a busca falha.
          setSearchResults([]);
          setSearchError(mensagemDeCarregamento(err, "os resultados"));
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, trimmedQuery]);

  const entries: MenuEntry[] = useMemo(
    () => [
      ...navMatches.map((item): MenuEntry => ({ kind: "nav", key: `nav:${item.path}`, item })),
      ...searchResults.map((item): MenuEntry => ({
        kind: "result",
        key: `result:${item.type}:${item.id}`,
        item,
      })),
    ],
    [navMatches, searchResults],
  );

  function runCommand(path: string) {
    onOpenChange(false);
    setQuery("");
    void navigate({ to: path });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => Math.min(current + 1, Math.max(entries.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      const target = entries[activeIndex];
      if (!target) return;
      runCommand(target.kind === "nav" ? target.item.path : target.item.route);
    }
  }

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (next) {
      setQuery("");
      setActiveIndex(0);
      setSearchResults([]);
      setSearchError(null);
    }
  }

  const showEmptyState = entries.length === 0 && !searching;

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        {/*
         * Centralização via wrapper flex, não `left-1/2 -translate-x-1/2` —
         * mesmo achado/correção de `Dialog.tsx` (Fase 7, doc 08).
         * `pointer-events-none`/`auto`: mesmo raciocínio de `Dialog.tsx` —
         * evita que a faixa transparente ao redor do menu intercepte
         * cliques atrás dela.
         */}
        <div className="pointer-events-none fixed inset-x-0 top-[14vh] z-50 flex justify-center px-4">
          {/*
           * Fase 5 item (c), alinhamento com o produto irmão (CMSaaS, decisão do dono, 11/10):
           * o Radix já marca o Content como role="dialog" por padrão, mas não marca
           * aria-modal — os dois ficam explícitos aqui. Não mexe na função de busca.
           */}
          <RadixDialog.Content
            role="dialog"
            aria-modal="true"
            aria-label="Busca e comandos"
            className="pointer-events-auto w-full max-w-[520px] overflow-hidden rounded-lg border border-border bg-surface shadow-sm outline-none"
          >
            <RadixDialog.Title className="sr-only">Busca e comandos</RadixDialog.Title>
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <SearchIcon className="text-text-muted" />
              <input
                autoFocus
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={onKeyDown}
                placeholder="Buscar empresas, pessoas, oportunidades, leads ou um comando…"
                className="h-6 flex-1 bg-transparent type-body text-text outline-none placeholder:text-text-muted"
              />
              <span className="rounded border border-border px-1.5 py-0.5 type-badge text-text-muted">
                Esc
              </span>
            </div>
            <div className="max-h-[400px] overflow-y-auto p-1.5">
              {navMatches.length > 0 ? (
                <>
                  <div className="px-2.5 py-1 type-eyebrow text-text-muted">Navegar</div>
                  {navMatches.map((item) => {
                    const index = entries.findIndex(
                      (e) => e.kind === "nav" && e.item.path === item.path,
                    );
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.path}
                        type="button"
                        data-active={index === activeIndex}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => runCommand(item.path)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left type-body text-text data-[active=true]:bg-mist data-[active=true]:text-accent"
                      >
                        <Icon />
                        {item.label}
                      </button>
                    );
                  })}
                </>
              ) : null}

              {trimmedQuery.length > 0 ? (
                <>
                  <div className="px-2.5 py-1 type-eyebrow text-text-muted">
                    Resultados{searching ? " — buscando…" : ""}
                  </div>
                  {searchError ? (
                    <InlineError message={searchError} className="px-2.5 py-2 type-aux" />
                  ) : null}
                  {!searching && !searchError && searchResults.length === 0 ? (
                    <p className="px-2.5 py-2 font-sans type-aux text-text-soft">
                      Nenhum resultado para a busca.
                    </p>
                  ) : null}
                  {searchResults.map((result) => {
                    const index = entries.findIndex(
                      (e) =>
                        e.kind === "result" &&
                        e.item.id === result.id &&
                        e.item.type === result.type,
                    );
                    const Icon = RESULT_TYPE_ICON[result.type];
                    const canCreateTask =
                      result.type === "company" || result.type === "opportunity";
                    return (
                      <div
                        key={`${result.type}:${result.id}`}
                        data-active={index === activeIndex}
                        onMouseEnter={() => setActiveIndex(index)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left data-[active=true]:bg-mist"
                      >
                        <button
                          type="button"
                          onClick={() => runCommand(result.route)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <Icon className="flex-shrink-0 text-text-muted" />
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate type-body text-text">{result.title}</span>
                            <span className="truncate type-aux text-text-muted">
                              {RESULT_TYPE_LABEL[result.type]}
                              {result.subtitle ? ` — ${result.subtitle}` : ""}
                            </span>
                          </span>
                        </button>
                        {canCreateTask ? (
                          <CreateTaskDialog
                            trigger={
                              <button
                                type="button"
                                title="Criar tarefa vinculada"
                                aria-label={`Criar tarefa vinculada a ${result.title}`}
                                className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-text-muted hover:bg-neutral-100 hover:text-accent"
                              >
                                <PlusIcon />
                              </button>
                            }
                            initialCompanyId={result.type === "company" ? result.id : undefined}
                            initialOpportunityId={
                              result.type === "opportunity" ? result.id : undefined
                            }
                            onCreated={() => onOpenChange(false)}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </>
              ) : null}

              {showEmptyState ? (
                <p className="px-2.5 py-3 type-body text-text-soft">Nenhum resultado.</p>
              ) : null}
            </div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
