import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, EmptyState, FilterBar, SkeletonStack } from "design-system";
import { listCompanies, type CompanyDetailDto, type CompanyListItemDto } from "../../api/companies.js";
import { CreateCompanyDialog } from "./CreateCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";
import { ImportCompaniesDialog } from "./ImportCompaniesDialog.js";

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

      <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar empresa…" searchLabel="Buscar empresas" />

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
      ) : (
        <DataTable
          columns={columns}
          data={companies}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/companies/${row.id}` })}
          pageSize={20}
          caption="Empresas"
        />
      )}
    </div>
  );
}
