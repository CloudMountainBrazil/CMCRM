import { celula } from "../../shared/celula.js";
import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatCount } from "../../shared/number.js";
import { formatCloseDate } from "../opportunities/format.js";
import { formatEventDateTimeLong } from "../../shared/datetime.js";
import { formatCurrencyBRL } from "../../shared/currency.js";
import {
  listAllProposals,
  archiveProposal,
  updateProposal,
  type ProposalGlobalListItemDto,
  type ProposalStatus,
} from "../../api/proposals.js";
import { proposalTotalValueNumber } from "./ProposalsPanel.js";
import { rotuloDoStatusDaProposta, versaoExibida } from "./format.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { podeArquivarProposta, useShellData } from "../../shell/useSession.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

/** Variante do selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
type BadgeTone = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeTone, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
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

/** Mesmos rótulos e tons de `ProposalsPanel.tsx` (aba Propostas de uma oportunidade) — a lista global não inventa vocabulário novo. */
const STATUS_VARIANT: Record<ProposalStatus, BadgeTone> = {
  rascunho: "inactive",
  aguardando_aprovacao: "warning",
  enviada: "warning",
  aceita: "success",
  recusada: "danger",
};

/**
 * Lista GLOBAL de propostas (decisão do dono, 11/10/2026): o item de menu "Propostas"
 * (`shell/nav.ts`, só visível com a integração Pre-Sales ligada) apontava para esta rota e
 * devolvia "Not Found" — a rota nunca existiu. Aqui a lista real, de todas as oportunidades,
 * já recortada pelo escopo de perfil do viewer no backend (`ProposalsService.listAll`, commit
 * `ebfb1fc`). Clicar numa linha abre a oportunidade na aba Propostas (`ProposalsPanel.tsx`,
 * que continua sendo o painel de UMA oportunidade e não é tocado por esta tela).
 *
 * Seleção de aba por `?tab=` — mesmo idioma de `routes/app/reports/index.tsx` (menu "Pipeline
 * em risco"/"Qualidade dos dados"). A rota de oportunidade ainda não declara `validateSearch`
 * para `tab`: isso é objeto da migração paralela de `OpportunityDetailPage.tsx`, fora deste
 * escopo — navegar com o parâmetro já pronto não quebra nada hoje (ele é descartado) e passa
 * a funcionar no instante em que aquela rota o aceitar.
 */
export function ProposalsPage() {
  const navigate = useNavigate();
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const archiveAction = useArchiveAction((id: string, payload: { archived: boolean }) =>
    payload.archived ? archiveProposal(id) : updateProposal(id, payload),
  );
  const podeArquivar = podeArquivarProposta(useShellData().user);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: arquivar exige `business.write` (BusinessWriteGuard).
  /**
   * `useAsyncData` (não `useEffect` com `setLoading(true)` síncrono) — mesmo motivo de
   * `MeetingsPage.tsx`: refetch controlado por dependência (`showArchived`), sem o
   * anti-padrão que `react-hooks/set-state-in-effect` proíbe.
   */
  const proposalsQuery = useAsyncData<ProposalGlobalListItemDto[]>(
    () => listAllProposals(showArchived),
    [showArchived],
  );
  const proposals = proposalsQuery.data ?? [];
  const loading = proposalsQuery.loading;

  function openProposal(proposal: ProposalGlobalListItemDto) {
    void navigate({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: proposal.opportunityId },
      search: { tab: "propostas" },
    });
  }

  const columns: ColumnDef<ProposalGlobalListItemDto>[] = [
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (proposal) => proposal.companyName,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-semibold text-text">
          {row.original.companyName}
          <ArchivedBadge archivedAt={row.original.archivedAt} />
        </span>
      ),
    },
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (proposal) => proposal.opportunityName,
      cell: ({ row }) => <span className="text-text">{row.original.opportunityName}</span>,
    },
    {
      id: "versao",
      header: "Versão",
      accessorFn: (proposal) => proposal.version,
      cell: ({ row }) => (
        <span className="type-eyebrow text-text-muted">v{versaoExibida(row.original)}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (proposal) => proposal.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {rotuloDoStatusDaProposta(row.original)}
        </Badge>
      ),
    },
    {
      id: "origem",
      header: "Origem",
      accessorFn: (proposal) => proposal.origin,
      cell: ({ row }) =>
        row.original.origin === "presales" ? (
          <Badge variant="inactive">CMPCP</Badge>
        ) : (
          <span className="text-text-muted">CRM</span>
        ),
    },
    {
      id: "valor",
      header: "Valor total",
      accessorFn: (proposal) => proposalTotalValueNumber(proposal),
      meta: { align: "right" },
      cell: ({ row }) => (
        <span>
          {row.original.priceMissing
            ? "sem preço"
            : formatCurrencyBRL(proposalTotalValueNumber(row.original), row.original.currency)}
        </span>
      ),
    },
    {
      id: "responsavel",
      header: "Responsável",
      accessorFn: (proposal) => proposal.responsibleUserName ?? "—",
    },
    {
      id: "validade",
      header: "Validade",
      accessorFn: (proposal) => proposal.validUntil ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">{formatCloseDate(row.original.validUntil)}</span>
      ),
    },
    {
      id: "enviada",
      header: "Enviada em",
      accessorFn: (proposal) => proposal.sentAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">{formatEventDateTimeLong(row.original.sentAt)}</span>
      ),
    },
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "",
      enableSorting: false,
      accessorFn: (proposal) => (proposal.archivedAt ? "1" : "0"),
      cell: ({ row }) => {
        const proposal = row.original;
        const rotulo = `v${proposal.version} — ${proposal.companyName}`;
        if (proposal.archivedAt) {
          if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
          return (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(proposal.id, rotulo, "unarchive");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
            >
              Desarquivar
            </button>
          );
        }
        if (!podeArquivar) return <span className="text-text-muted">—</span>;
        return (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              archiveAction.request(proposal.id, rotulo, "archive");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
          >
            Arquivar
          </button>
        );
      },
    },
  ];

  const contagem = proposals.length;
  const rotuloDeContagem = contagem === 1 ? "proposta" : "propostas";

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : proposalsQuery.error && contagem === 0
        ? undefined
        : `${formatCount(contagem)} ${rotuloDeContagem}`,
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-center gap-2">
        <ArchiveFilterToggle
          checked={showArchived}
          onChange={setShowArchived}
          id="mostrar-arquivados-propostas"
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
      ) : proposalsQuery.error ? (
        <InlineError
          message={mensagemDeCarregamento(proposalsQuery.error, "as propostas")}
          variant="banner"
          onRetry={proposalsQuery.refetch}
        />
      ) : proposals.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="type-card-title text-text">Nenhuma proposta registrada ainda</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Propostas aparecem aqui assim que forem criadas na aba Propostas de uma oportunidade, ou
            recebidas do CMPCP.
          </p>
        </div>
      ) : (
        <ProposalTable columns={columns} rows={proposals} onRowClick={openProposal} />
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => proposalsQuery.refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`) — mesma técnica de
 * `OpportunityTable` em `OpportunitiesPage.tsx` (tela-modelo) e `LeadTable` em `LeadsPage.tsx`:
 * ordenação por coluna e paginação de 20 em 20, sem `selectable`.
 */
function ProposalTable({
  columns,
  rows,
  onRowClick,
}: {
  columns: ColumnDef<ProposalGlobalListItemDto>[];
  rows: ProposalGlobalListItemDto[];
  onRowClick: (row: ProposalGlobalListItemDto) => void;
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
          <caption className="sr-only">Propostas</caption>
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * doc 19 Fase 7: coluna SEM rótulo não é ordenável — nenhuma coluna desta
                   * tabela está nesse caso hoje, mas a guarda é a mesma do `DataTable`
                   * removido, não um atalho que assume "aqui sempre tem nome".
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
                          /*
                           * doc 19 Fase 7: o alvo de toque é a altura do cabeçalho, não a
                           * altura da palavra (mínimo 24px, WCAG 2.5.8). `-my` anula o vão
                           * que o `h-9` do `<th>` já reserva, para o cabeçalho não crescer.
                           */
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
                        data-rotulo={rotuloDoCartao(cell.column, "empresa")}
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
