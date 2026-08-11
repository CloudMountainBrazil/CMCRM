import { useMemo, useState } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { useNavigate } from "@tanstack/react-router";
import { ALL_NAV_ITEMS } from "./nav";
import { SearchIcon } from "./icons";

export interface CommandMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Busca/command menu do topbar (⌘K / Ctrl+K), interação obrigatória do App
 * Shell (doc 05 §9.1: "abrir busca; executar comando"). Portado do padrão
 * `.cmdk-overlay` de `design/app-shell-meu-dia-v1.html`. Filtra pelos itens
 * de navegação; executar um comando navega e fecha o menu.
 */
export function CommandMenu({ open, onOpenChange }: CommandMenuProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const unique = Array.from(new Map(ALL_NAV_ITEMS.map((item) => [item.path, item])).values());
    return normalized
      ? unique.filter((item) => item.label.toLowerCase().includes(normalized))
      : unique;
  }, [query]);

  function runCommand(path: string) {
    onOpenChange(false);
    setQuery("");
    void navigate({ to: path });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => Math.min(current + 1, Math.max(results.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      const target = results[activeIndex];
      if (target) runCommand(target.path);
    }
  }

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (next) {
      setQuery("");
      setActiveIndex(0);
    }
  }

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
          <RadixDialog.Content
            aria-label="Busca e comandos"
            className="pointer-events-auto w-full max-w-[520px] overflow-hidden rounded-lg border border-border bg-surface shadow-ds-card outline-none"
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
                placeholder="Buscar ou executar um comando…"
                className="h-6 flex-1 bg-transparent font-sans text-[13px] text-text outline-none placeholder:text-text-muted"
              />
              <span className="rounded border border-border px-1.5 py-0.5 font-sans text-[11px] text-text-muted">
                Esc
              </span>
            </div>
            <div className="max-h-[320px] overflow-y-auto p-1.5">
              <div className="px-2.5 py-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
                Navegar
              </div>
              {results.length === 0 ? (
                <p className="px-2.5 py-3 font-sans text-[13px] text-text-soft">
                  Nenhum resultado.
                </p>
              ) : (
                results.map((item, index) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      data-active={index === activeIndex}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runCommand(item.path)}
                      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left font-sans text-[13px] text-text data-[active=true]:bg-mist data-[active=true]:text-accent"
                    >
                      <Icon />
                      {item.label}
                    </button>
                  );
                })
              )}
            </div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
