import type { ReactNode } from "react";
import { cx } from "../../utils/cx";
import { Input } from "../Input/Input";

export interface FilterBarProps {
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/*
 * Barra de filtros reutilizável (design-system-v1.html/empresas-v1.html
 * `.filter-row`): busca + filtros compostos (Select, chips) + ações à
 * direita. Não conhece o DataTable — o consumidor decide como cada filtro
 * afeta os dados (globalFilter do TanStack Table, filtragem local, etc.).
 */
export function FilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = "Buscar...",
  searchLabel = "Buscar",
  children,
  actions,
  className,
}: FilterBarProps) {
  return (
    <div className={cx("flex flex-wrap items-center gap-2", className)}>
      {onSearchChange ? (
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <Input
            type="search"
            aria-label={searchLabel}
            placeholder={searchPlaceholder}
            value={searchValue}
            onChange={(event) => onSearchChange(event.target.value)}
            className="w-56 pl-7"
          />
        </div>
      ) : null}
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="5.2" cy="5.2" r="4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8.2 8.2L11 11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
