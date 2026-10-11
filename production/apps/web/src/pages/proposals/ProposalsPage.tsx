import { useEffect, useState, type ReactNode } from "react";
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
  type ProposalGlobalListItemDto,
  type ProposalStatus,
} from "../../api/proposals.js";
import { proposalTotalValueNumber } from "./ProposalsPanel.js";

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
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/** Mesmos rótulos e tons de `ProposalsPanel.tsx` (aba Propostas de uma oportunidade) — a lista global não inventa vocabulário novo. */
const STATUS_LABEL: Record<ProposalStatus, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};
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
  const [proposals, setProposals] = useState<ProposalGlobalListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);

  useEffect(() => {
    listAllProposals().then(
      (data) => {
        setProposals(data);
        setLoading(false);
      },
      (erro: unknown) => {
        setErroDeCarregamento(mensagemDeCarregamento(erro, "as propostas"));
        setLoading(false);
      },
    );
  }, []);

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
        <span className="font-semibold text-text">{row.original.companyName}</span>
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
        <span className="font-mono text-[11px] text-text-muted">v{row.original.version}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (proposal) => proposal.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      id: "origem",
      header: "Origem",
      accessorFn: (proposal) => proposal.origin,
      cell: ({ row }) =>
        row.original.origin === "presales" ? (
          <Badge variant="inactive">Pre-Sales</Badge>
        ) : (
          <span className="text-text-muted">CRM</span>
        ),
    },
    {
      id: "valor",
      header: "Valor total",
      accessorFn: (proposal) => proposalTotalValueNumber(proposal),
      meta: { align: "right" },
      cell: ({ row }) => <span>{formatCurrencyBRL(proposalTotalValueNumber(row.original))}</span>,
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
  ];

  const contagem = proposals.length;
  const rotuloDeContagem = contagem === 1 ? "proposta" : "propostas";

  usePageChrome({
    subtitle: loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`,
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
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
      ) : proposals.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7">
          <h4 className="font-sans text-sm font-semibold text-text">
            Nenhuma proposta registrada ainda
          </h4>
          <p className="max-w-[46ch] font-sans text-sm text-text-soft">
            Propostas aparecem aqui assim que forem criadas na aba Propostas de uma oportunidade, ou
            recebidas do Pre-Sales.
          </p>
        </div>
      ) : (
        <ProposalTable columns={columns} rows={proposals} onRowClick={openProposal} />
      )}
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
        <table className="w-full border-collapse font-sans text-sm">
          <caption className="sr-only">Propostas</caption>
          <thead>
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
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 text-[11px] font-mono font-semibold uppercase tracking-[0.05em] text-text-muted ${align === "right" ? "text-right" : "text-left"}`}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          /*
                           * doc 19 Fase 7: o alvo de toque é a altura do cabeçalho, não a
                           * altura da palavra (mínimo 24px, WCAG 2.5.8). `-my` anula o vão
                           * que o `h-9` do `<th>` já reserva, para o cabeçalho não crescer.
                           */
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono uppercase tracking-[0.05em] text-text-muted hover:text-text ${align === "right" ? "flex-row-reverse" : ""}`}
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
          <tbody>
            {tableRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-6 text-center text-text-muted">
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
                  className="cursor-pointer border-b border-border last:border-b-0 hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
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
                        className={`h-9 px-2.5 text-text ${align === "right" ? "text-right tabular-nums" : ""}`}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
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
        <div className="flex items-center justify-between font-sans text-[11px] text-text-muted">
          <span>
            {firstRow}–{lastRow} de {total}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-semibold text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Anterior
            </button>
            <button
              type="button"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-semibold text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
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
