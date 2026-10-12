import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import type { NavGroup, NavItem } from "./nav.js";

export interface NavDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Já filtrado por `isNavItemVisible` — mesma lista que a barra larga mostra fora dos grupos. */
  navTop: NavItem[];
  /** Cru: cada item ainda passa por `isNavItemVisible` aqui dentro, igual à barra larga. */
  navGroups: NavGroup[];
  navAdmin: NavItem;
  isNavItemVisible: (item: NavItem) => boolean;
  isActive: (item: NavItem) => boolean;
  /** Mesma regra do botão "Administração" na barra larga (`AppBar.tsx`): `startsWith`, não
   * o `isActive` genérico — item de árvore, qualquer sub-rota de `/app/admin/*` conta. */
  navAdminIsActive: boolean;
  countFor: (item: NavItem) => number | undefined;
}

/**
 * Link de um item dentro da gaveta — mesma anatomia e navegação do `NavLink` de `Sidebar.tsx`
 * (âncora manual, não `<Link>`, pelo mesmo motivo: `aria-current`/`data-status` automáticos do
 * TanStack Router não respeitam a aba de destino nem o item "Administração" em sub-rota).
 * Fecha a gaveta ao navegar — é o item 1 do contrato, "clicar num item navega e fecha".
 */
function DrawerLink({
  item,
  count,
  isActiveItem,
  onNavigated,
}: {
  item: NavItem;
  count?: number;
  isActiveItem: boolean;
  onNavigated: () => void;
}) {
  const Icon = item.icon;
  const navigate = useNavigate();
  const href = item.tab ? `${item.path}?tab=${item.tab}` : item.path;
  return (
    <a
      href={href}
      title={item.label}
      aria-current={isActiveItem ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        void navigate({ to: item.path, search: item.tab ? { tab: item.tab } : {} });
        onNavigated();
      }}
      className="flex h-9 items-center gap-2.5 rounded-md px-2.5 font-sans text-sm text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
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
 * Gaveta de navegação — abaixo de `xl` (1280px) a barra larga some (`AppBar.tsx`) e este
 * botão/gaveta é o único caminho até o menu (decisão do dono, "toda interface do CMCRM deve
 * ser responsiva", 12/10/2026). Lista EXATAMENTE os mesmos itens da barra larga: quem chama
 * já filtra (`isNavItemVisible`) e já resolve `isActive`/contador — esta peça só desenha, não
 * decide o que aparece, para não duplicar a lógica de gate em dois lugares.
 *
 * `RadixDialog` cuida de `role="dialog"`, da armadilha de foco, do Esc e de devolver o foco
 * ao botão que abriu — mesmo padrão do `Dialog` de `ui.tsx`, aqui como painel lateral (slide
 * da esquerda) em vez de modal centrado, porque a lista de itens é alta e o modal de 380px é
 * estreito demais para o grupo "Relacionamentos".
 */
export function NavDrawer({
  open,
  onOpenChange,
  navTop,
  navGroups,
  navAdmin,
  isNavItemVisible,
  isActive,
  navAdminIsActive,
  countFor,
}: NavDrawerProps) {
  const fechar = () => onOpenChange(false);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <RadixDialog.Content className="fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col gap-0.5 overflow-y-auto border-r border-border bg-surface p-2 shadow-2xl outline-none">
          <div className="mb-1 flex items-center justify-between gap-3 px-2 py-1.5">
            <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
              Menu
            </RadixDialog.Title>
            <RadixDialog.Close
              aria-label="Fechar menu"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </RadixDialog.Close>
          </div>

          <div className="flex flex-col gap-0.5">
            {navTop.map((item) => (
              <DrawerLink
                key={item.label}
                item={item}
                count={countFor(item)}
                isActiveItem={isActive(item)}
                onNavigated={fechar}
              />
            ))}
          </div>

          {navGroups.map((group) => (
            <div key={group.title ?? ""} className="mt-1 flex flex-col gap-0.5">
              {group.title ? (
                <div className="px-2.5 pb-1 pt-2 font-mono text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  {group.title}
                </div>
              ) : null}
              {group.items.filter(isNavItemVisible).map((item) => (
                <DrawerLink
                  key={item.label}
                  item={item}
                  count={countFor(item)}
                  isActiveItem={isActive(item)}
                  onNavigated={fechar}
                />
              ))}
            </div>
          ))}

          <div className="mt-2 border-t border-border pt-2">
            <DrawerLink item={navAdmin} isActiveItem={navAdminIsActive} onNavigated={fechar} />
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
