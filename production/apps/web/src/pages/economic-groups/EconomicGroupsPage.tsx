import { celula } from "../../shared/celula.js";
import { formatarTotaisPorMoeda } from "../../shared/currency.js";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useNavigate } from "@tanstack/react-router";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  listEconomicGroups,
  updateEconomicGroup,
  type EconomicGroupListItemDto,
} from "../../api/economic-groups.js";
import { CreateEconomicGroupDialog } from "./CreateEconomicGroupDialog.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { POTENTIAL_LABEL, POTENTIAL_VARIANT, type BadgeTone } from "./format.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

const badgeToneClasses: Record<BadgeTone, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  inactive: "bg-inactive",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/**
 * Grupos econômicos (doc 12 Fase 1) — objeto de primeira classe do doc 01 §7.4, sem módulo
 * de backend em nenhuma das 27 fases do Gate F (achado real desta fase, confirmado por grep
 * antes de começar). Decisão do proprietário do produto: construir o módulo completo, não o
 * subconjunto reduzido que o protótipo usava. Mesma estrutura de tabela/busca real (FTS
 * backend, nunca filtro em memória) já usada por `CompaniesPage`.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote compartilhado — mesma técnica já aplicada a `OpportunitiesPage.tsx` (tela-modelo).
 */
export function EconomicGroupsPage() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<EconomicGroupListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [generation, setGeneration] = useState(0);
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivado, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const archiveAction = useArchiveAction(updateEconomicGroup);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: arquivar exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`: busca real debounced em 250ms, não um fetch simples.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listEconomicGroups(searchQuery, showArchived).then(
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
  }, [searchQuery, generation, showArchived]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  const columns: ColumnDef<EconomicGroupListItemDto>[] = [
    {
      id: "grupo",
      header: "Grupo",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-semibold text-text">
          {row.original.name}
          <ArchivedBadge archivedAt={row.original.archivedAt} />
        </span>
      ),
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
      cell: ({ row }) => (
        <span>
          {formatarTotaisPorMoeda(
            row.original.openPipelineValueByCurrency,
            row.original.openPipelineValue,
          )}
        </span>
      ),
    },
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "",
      enableSorting: false,
      accessorFn: (row) => (row.archivedAt ? "1" : "0"),
      cell: ({ row }) => {
        const group = row.original;
        if (group.archivedAt) {
          if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
          return (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(group.id, group.name, "unarchive");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
            >
              Desarquivar
            </button>
          );
        }
        if (!podeEscrever) return <span className="text-text-muted">—</span>;
        return (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              archiveAction.request(group.id, group.name, "archive");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
          >
            Arquivar
          </button>
        );
      },
    },
  ];

  const economicGroupsActions = useMemo(
    () => (
      <CreateEconomicGroupDialog
        onCreated={(group) => {
          refetch();
          void navigate({ to: `/app/groups/${group.id}` });
        }}
      />
    ),
    [navigate, refetch],
  );

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : `${groups.length} ${groups.length === 1 ? "grupo" : "grupos"}`,
    actions: economicGroupsActions,
  });

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            aria-label="Buscar grupos econômicos"
            placeholder="Buscar grupo econômico…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 pl-7 font-sans text-xs text-text focus:border-accent"
          />
        </div>
        <ArchiveFilterToggle
          checked={showArchived}
          onChange={setShowArchived}
          id="mostrar-arquivados-grupos"
        />
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <div className="flex max-w-[420px] flex-col gap-2.5">
            <div className="skeleton-line" style={{ width: "30%" }} />
            <div className="skeleton-line" style={{ width: "70%" }} />
            <div className="skeleton-line" style={{ width: "50%" }} />
          </div>
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : groups.length === 0 && !searchQuery.trim() ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">
            Nenhum grupo econômico cadastrado ainda
          </h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Crie o primeiro grupo para agrupar empresas relacionadas.
          </p>
        </div>
      ) : groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhum resultado para a busca</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Ajuste o termo buscado ou limpe a busca.
          </p>
        </div>
      ) : (
        <GroupTable
          columns={columns}
          rows={groups}
          onRowClick={(row) => navigate({ to: `/app/groups/${row.id}` })}
        />
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`), Fase 3 — mesma
 * técnica de `OpportunityTable` em `OpportunitiesPage.tsx` (Fase 2-B): ordenação por coluna,
 * paginação (mesmo `pageSize` que a página já passava, 20) e alinhamento por coluna
 * (`meta.align`), sem `selectable` — esta tabela nunca usou seleção de linha.
 */
function GroupTable({
  columns,
  rows,
  onRowClick,
}: {
  columns: ColumnDef<EconomicGroupListItemDto>[];
  rows: EconomicGroupListItemDto[];
  onRowClick: (row: EconomicGroupListItemDto) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    getRowId: (row) => row.id,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  const tableRows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          <caption className="sr-only">Grupos econômicos</caption>
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * doc 19 Fase 7: coluna SEM rótulo não é ordenável — nenhuma coluna desta
                   * tabela está nesse caso hoje, mas a guarda é a mesma do `DataTable` removido,
                   * não um atalho que assume "aqui sempre tem nome".
                   */
                  const rotuloDoCabecalho = header.column.columnDef.header;
                  const cabecalhoTemNome =
                    typeof rotuloDoCabecalho === "string" ? rotuloDoCabecalho.trim() !== "" : true;
                  const canSort = header.column.getCanSort() && cabecalhoTemNome;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sortState === "asc"
                          ? "ascending"
                          : sortState === "desc"
                            ? "descending"
                            : "none"
                      }
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 type-th text-text-muted ${align === "right" ? "text-right" : "text-left"}`}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono text-text-muted hover:text-text ${align === "right" ? "flex-row-reverse" : ""}`}
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <SortIcon direction={sortState} />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className={cartoes.bloco}>
            {tableRows.length === 0 ? (
              <tr className={cartoes.bloco}>
                <td
                  colSpan={columns.length}
                  className={`${cartoes.bloco} px-2.5 py-6 text-center text-text-muted`}
                >
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              tableRows.map((row) => (
                // `role="row"` é o padrão implícito de `<tr>` — não sobrescrever para "button"
                // (bug real encontrado na Fase 9, doc 08): invalida a cadeia ARIA que os `<td>`
                // filhos precisam para expor `role="cell"`. `tabIndex`/`onClick`/`onKeyDown` já
                // tornam a linha operável por teclado sem precisar de `role="button"`.
                <tr
                  key={row.id}
                  tabIndex={0}
                  aria-label={`Abrir detalhes da linha ${row.index + 1}`}
                  className={`${cartoes.linha} cursor-pointer border-b border-border last:border-b-0 hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2`}
                  onClick={() => onRowClick(row.original)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onRowClick(row.original);
                    }
                  }}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        data-rotulo={rotuloDoCartao(cell.column, "grupo")}
                        className={`h-9 px-2.5 text-text ${cartoes.celula} ${align === "right" ? "text-right tabular-nums max-md:text-left" : ""}`}
                      >
                        {celula(cell)}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {total > currentPageSize ? (
        <div className="flex items-center justify-between font-sans type-aux text-text-muted">
          <span>
            {firstRow}–{lastRow} de {total}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Anterior
            </button>
            <button
              type="button"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Próxima
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  return (
    <svg
      width="8"
      height="10"
      viewBox="0 0 8 10"
      fill="none"
      aria-hidden="true"
      className="flex-shrink-0"
    >
      <path d="M4 0L7 3.5H1L4 0Z" fill="currentColor" opacity={direction === "asc" ? 1 : 0.35} />
      <path d="M4 10L1 6.5H7L4 10Z" fill="currentColor" opacity={direction === "desc" ? 1 : 0.35} />
    </svg>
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
