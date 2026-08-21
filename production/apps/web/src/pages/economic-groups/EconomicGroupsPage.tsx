import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataTable, EmptyState, FilterBar, SkeletonStack } from "design-system";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { listEconomicGroups, type EconomicGroupListItemDto } from "../../api/economic-groups.js";
import { CreateEconomicGroupDialog } from "./CreateEconomicGroupDialog.js";
import { formatCurrencyBRL, POTENTIAL_LABEL, POTENTIAL_VARIANT } from "./format.js";

/**
 * Grupos econômicos (doc 12 Fase 1) — objeto de primeira classe do doc 01 §7.4, sem módulo
 * de backend em nenhuma das 27 fases do Gate F (achado real desta fase, confirmado por grep
 * antes de começar). Decisão do proprietário do produto: construir o módulo completo, não o
 * subconjunto reduzido que o protótipo usava. Mesma estrutura de tabela/busca real (FTS
 * backend, nunca filtro em memória) já usada por `CompaniesPage`.
 */
export function EconomicGroupsPage() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<EconomicGroupListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [generation, setGeneration] = useState(0);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`: busca real debounced em 250ms, não um fetch simples.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listEconomicGroups(searchQuery).then(
        (data) => {
          if (cancelled) return;
          setGroups(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "os grupos econômicos"));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  const columns: ColumnDef<EconomicGroupListItemDto>[] = [
    {
      id: "grupo",
      header: "Grupo",
      accessorFn: (row) => row.name,
      cell: ({ row }) => <span className="font-semibold text-text">{row.original.name}</span>,
    },
    { id: "setor", header: "Setor", accessorFn: (row) => row.sector || "—" },
    {
      id: "potencial",
      header: "Potencial",
      accessorFn: (row) => row.potential ?? "",
      cell: ({ row }) =>
        row.original.potential ? (
          <Badge variant={POTENTIAL_VARIANT[row.original.potential] ?? "inactive"}>
            {POTENTIAL_LABEL[row.original.potential] ?? row.original.potential}
          </Badge>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      id: "classificacao",
      header: "Classificação",
      accessorFn: (row) => row.classification ?? "—",
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.responsibleName ?? "—" },
    {
      id: "empresas",
      header: "Empresas",
      accessorFn: (row) => row.companyCount,
      meta: { align: "right" },
    },
    {
      id: "pipeline",
      header: "Pipeline aberto",
      accessorFn: (row) => row.openPipelineValue,
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
  ];

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Grupos econômicos</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading
              ? "Carregando…"
              : `${groups.length} ${groups.length === 1 ? "grupo" : "grupos"}`}
          </p>
        </div>
        <CreateEconomicGroupDialog
          onCreated={(group) => {
            refetch();
            void navigate({ to: `/app/groups/${group.id}` });
          }}
        />
      </div>

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar grupo econômico…"
        searchLabel="Buscar grupos econômicos"
      />

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : groups.length === 0 && !searchQuery.trim() ? (
        <EmptyState
          title="Nenhum grupo econômico cadastrado ainda"
          description="Crie o primeiro grupo para agrupar empresas relacionadas."
        />
      ) : groups.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
        />
      ) : (
        <DataTable
          columns={columns}
          data={groups}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/groups/${row.id}` })}
          pageSize={20}
          caption="Grupos econômicos"
        />
      )}
    </div>
  );
}
