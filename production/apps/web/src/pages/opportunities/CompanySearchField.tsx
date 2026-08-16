import { useEffect, useState } from "react";
import { Input } from "design-system";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";

export interface CompanySearchFieldProps {
  id?: string;
  placeholder?: string;
  onSelect: (company: CompanyListItemDto) => void;
}

/**
 * Autocomplete mínimo de empresa — não existe um `Combobox` no design-system ainda (só
 * `Select`, um dropdown fechado de opções fixas, sem busca), então esta página monta a
 * combinação mais simples que já é padrão no resto do frontend real: `Input` de busca com
 * debounce (mesmo padrão de `FilterBar`/`CompaniesPage`) + lista de resultados reais via
 * `GET /companies?q=`. Usado por `CreateOpportunityDialog` (Oportunidades) e
 * `ConvertLeadDialog` (Leads) — decisão local desta fase, componente não promovido ao
 * design-system porque só estes dois consumidores existem até aqui.
 */
export function CompanySearchField({ id, placeholder, onSelect }: CompanySearchFieldProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CompanyListItemDto[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`/`EconomicGroupsPage.tsx`: busca real debounced em 250ms.
   */
  useEffect(() => {
    if (!query.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado abaixo: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(() => {
      listCompanies(query).then((data) => {
        if (!cancelled) {
          setResults(data);
          setLoading(false);
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query]);

  function handleSelect(company: CompanyListItemDto) {
    onSelect(company);
    setQuery(company.name);
    setOpen(false);
  }

  return (
    <div className="relative flex flex-col gap-1.5">
      <Input
        id={id}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder ?? "Buscar empresa…"}
        autoComplete="off"
      />
      {open && query.trim() ? (
        <div className="absolute top-full z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-ds border border-border bg-surface shadow-ds-card">
          {loading ? (
            <p className="px-2.5 py-2 font-sans text-xs text-text-muted">Buscando…</p>
          ) : results.length === 0 ? (
            <p className="px-2.5 py-2 font-sans text-xs text-text-muted">
              Nenhuma empresa encontrada.
            </p>
          ) : (
            results.map((company) => (
              <button
                key={company.id}
                type="button"
                className="flex w-full flex-col items-start px-2.5 py-1.5 text-left hover:bg-mist"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(company)}
              >
                <span className="font-sans text-xs font-semibold text-text">{company.name}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
