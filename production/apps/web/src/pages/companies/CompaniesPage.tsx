import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataTable, EmptyState, FilterBar, Select, SkeletonStack } from "design-system";
import { listCompanies, type CompanyDetailDto, type CompanyListItemDto } from "../../api/companies.js";
import { CreateCompanyDialog } from "./CreateCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";
import { ImportCompaniesDialog } from "./ImportCompaniesDialog.js";

const ALL_FILTER = "todos";

/**
 * Empresas (Fase 2, doc 10 §3) — evolução real de `CompaniesPage.tsx` do protótipo (Gate
 * D): mesma tabela/posição de botões, agora dado real via `GET /companies` e busca real
 * (`?q=`, FTS + pg_trgm no backend — nunca `.filter()`/`.includes()` em memória, que era o
 * que o protótipo fazia e este critério de validação da fase proíbe explicitamente).
 * "Importar" e "+ Empresa" eram toasts/simulação fora de escopo no protótipo; aqui são
 * ações reais (`ImportCompaniesDialog`/`CreateCompanyDialog`).
 */
export function CompaniesPage() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<CompanyListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [segmentFilter, setSegmentFilter] = useState(ALL_FILTER);
  const [ownerFilter, setOwnerFilter] = useState(ALL_FILTER);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(() => {
      listCompanies(searchQuery).then((data) => {
        if (!cancelled) {
          setCompanies(data);
          setLoading(false);
        }
      });
    }, 250); // debounce da busca real contra o backend (FTS não é filtro em memória — cada digitação aciona uma query real)
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  function handleCreated(company: CompanyDetailDto) {
    refetch();
    void navigate({ to: `/app/companies/${company.id}` });
  }

  /**
   * Filtros de Segmento/Responsável (doc 12 Fase 4): mesma UX do protótipo
   * (`CompaniesPage.tsx`), aplicados em memória sobre a página já buscada — não é o mesmo
   * `filtro em array` proibido pelo doc 10 §3 (isso é sobre a BUSCA por texto, que aqui
   * continua real via `?q=` no backend); as opções derivam do dado real já carregado, não
   * de um catálogo fixo.
   */
  const segmentOptions = useMemo(() => Array.from(new Set(companies.map((company) => segmentLabel(company)))).sort(), [companies]);
  const ownerOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const company of companies) {
      if (company.ownerUserId && company.ownerName) seen.set(company.ownerUserId, company.ownerName);
    }
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [companies]);
  const filteredCompanies = companies.filter((company) => {
    const matchesSegment = segmentFilter === ALL_FILTER || segmentLabel(company) === segmentFilter;
    const matchesOwner = ownerFilter === ALL_FILTER || company.ownerUserId === ownerFilter;
    return matchesSegment && matchesOwner;
  });
  const filtersActive = segmentFilter !== ALL_FILTER || ownerFilter !== ALL_FILTER;

  function clearFilters() {
    setSegmentFilter(ALL_FILTER);
    setOwnerFilter(ALL_FILTER);
  }

  const columns: ColumnDef<CompanyListItemDto>[] = [
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-semibold text-text">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-mist text-[8.5px] font-bold text-accent">
            {row.original.name
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </span>
          {row.original.name}
        </span>
      ),
    },
    { id: "segmento", header: "Segmento", accessorFn: (row) => segmentLabel(row) },
    {
      id: "grupo",
      header: "Grupo",
      accessorFn: (row) => row.economicGroupName ?? "—",
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName ?? "—" },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => row.relationshipStatus,
      cell: ({ row }) => {
        const badge = companyStatusBadge(row.original);
        return <Badge variant={badge.variant}>{badge.label}</Badge>;
      },
    },
    {
      id: "ultima",
      header: "Última interação",
      accessorFn: (row) => row.lastInteractionAt ?? "",
      cell: ({ row }) => <span className="text-text-muted">{formatLastInteraction(row.original.lastInteractionAt)}</span>,
    },
    { id: "proxima", header: "Próxima ação", accessorFn: (row) => row.nextAction ?? "—" },
  ];

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Empresas</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading ? "Carregando…" : `${companies.length} ${companies.length === 1 ? "registro" : "registros"}`}
          </p>
        </div>
        <div className="flex gap-2">
          <ImportCompaniesDialog onImported={refetch} />
          <CreateCompanyDialog onCreated={handleCreated} />
        </div>
      </div>

      <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar empresa…" searchLabel="Buscar empresas">
        <Select
          aria-label="Filtrar por segmento"
          value={segmentFilter}
          onValueChange={setSegmentFilter}
          options={[{ value: ALL_FILTER, label: "Segmento: todos" }, ...segmentOptions.map((segment) => ({ value: segment, label: segment }))]}
          className="w-44"
        />
        <Select
          aria-label="Filtrar por responsável"
          value={ownerFilter}
          onValueChange={setOwnerFilter}
          options={[{ value: ALL_FILTER, label: "Responsável: todos" }, ...ownerOptions.map((owner) => ({ value: owner.id, label: owner.name }))]}
          className="w-44"
        />
        {filtersActive ? (
          <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
            Limpar filtros
          </Button>
        ) : null}
      </FilterBar>

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : companies.length === 0 && !searchQuery.trim() ? (
        <EmptyState
          title="Nenhuma empresa cadastrada ainda"
          description="Crie a primeira empresa ou importe sua carteira atual por CSV."
        />
      ) : companies.length === 0 ? (
        <EmptyState title="Nenhum resultado para a busca" description="Ajuste o termo buscado ou limpe a busca." />
      ) : filteredCompanies.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste os filtros ou limpe-os para ver todos os registros."
          action={
            <Button variant="secondary" onClick={clearFilters}>
              Limpar filtros
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredCompanies}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/companies/${row.id}` })}
          pageSize={20}
          caption="Empresas"
        />
      )}
    </div>
  );
}
