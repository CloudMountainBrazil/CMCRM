import { celula } from "../../shared/celula.js";
import { useState, type ReactNode } from "react";
import { usePodeEscrever } from "../../shared/permissao.js";
import { Link, useNavigate } from "@tanstack/react-router";
import { Popover as RadixPopover } from "radix-ui";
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
import {
  listLeads,
  updateLead,
  type LeadDto,
  type LeadScoreSeverity,
  type LeadStatus,
} from "../../api/leads.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { formatCount } from "../../shared/number.js";
import { SCORE_FAIXA_LABEL } from "./scoreFaixa.js";
import { ExportarCsvDaLista } from "../../shared/ExportarCsvButton.js";
import { CreateLeadDialog, LEAD_ORIGIN_LABEL } from "./CreateLeadDialog.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  CustomFieldFilterValueInput,
  useCustomFieldDefinitions,
} from "../../shared/CustomFieldsSection.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

/** Variante do selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import (Fase 3). */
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

const STATUS_VARIANT: Record<LeadStatus, BadgeTone> = {
  novo: "warning",
  "em-qualificacao": "warning",
  qualificado: "success",
  convertido: "success",
  descartado: "inactive",
};
const STATUS_LABEL: Record<LeadStatus, string> = {
  novo: "Novo",
  "em-qualificacao": "Em qualificação",
  qualificado: "Qualificado",
  convertido: "Convertido",
  descartado: "Descartado",
};

const SCORE_SEVERITY_VARIANT: Record<LeadScoreSeverity, BadgeTone> = {
  quente: "success",
  neutro: "inactive",
  frio: "danger",
};

/**
 * Nota de limitação (doc 05 "pontuação de lead vira mecanismo", 13/10/2026): só a origem tem
 * peso medido hoje (±5); idade foi medida e EXCLUÍDA (correlação 0,008, n=90), não "ainda não
 * medida". Decisão do dono, 19/10/2026: a tela não pode prometer discriminação que o dado não
 * sustenta — a nota fica alcançável na própria lista, não só em documentação.
 */
const SCORE_LIMITATION_TEXT =
  "Só a origem do lead é mensurável hoje. Idade foi excluída (correlação 0,008).";

/**
 * Popover local — mesma anatomia do `InfoPopover` de `pages/opportunities/` (radix-ui
 * direto), sem o import cross-página: mesma técnica de reimplementação local já usada no
 * `Badge` acima (Fase 3, doc VOCABULARIO-DE-CLASSES.md).
 */
function ScoreInfoPopover({
  trigger,
  triggerLabel,
  text,
}: {
  trigger: ReactNode;
  triggerLabel: string;
  text: string;
}) {
  return (
    <RadixPopover.Root>
      <RadixPopover.Trigger asChild aria-label={triggerLabel}>
        {trigger}
      </RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          sideOffset={6}
          className="z-50 w-64 rounded-lg border border-border bg-surface p-3.5 font-sans type-aux text-text shadow-sm outline-none"
        >
          {text}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

/**
 * Leads (Fase 3, doc 10 §3, módulo `leads`) — evolução real da lista do protótipo
 * (`LeadsPage.tsx`, que só tinha 1 lead fixo do dataset mock e delegava qualificação/
 * conversão inteiramente para a fila de Comunicações, módulo só real na Fase 5). Aqui:
 * dado real via `GET /leads`, e um fluxo de conversão próprio e simples
 * (`ConvertLeadDialog`, na tela de detalhe) — suficiente para o escopo desta fase, sem
 * duplicar o Roteiro C completo de Comunicações.
 *
 * `GET /leads` não documenta um parâmetro `?q=` no contrato desta fase (diferente de
 * `/companies`/`/opportunities`) — a busca abaixo filtra em memória sobre a lista já
 * carregada, decisão local forçada pelo contrato real disponível, não um atalho evitável.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote compartilhado — mesma técnica já aplicada a `OpportunitiesPage.tsx` (tela-modelo).
 */
export function LeadsPage() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivado, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const archiveAction = useArchiveAction(updateLead);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: arquivar exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();
  /** U-CRMB-22-LISTA (dono 09/11/2026) — coluna/filtro de lista por campo personalizado. */
  const customFieldDefinitions = useCustomFieldDefinitions("lead");
  const [customFieldFilterId, setCustomFieldFilterId] = useState("");
  const [customFieldFilterValue, setCustomFieldFilterValue] = useState("");

  /**
   * `useAsyncData` (não `useEffect` com `setLoading(true)` síncrono) — mesmo motivo de
   * `MeetingsPage.tsx`/`ProposalsPage.tsx`: refetch controlado por dependência
   * (`showArchived`), sem o anti-padrão que `react-hooks/set-state-in-effect` proíbe.
   * `leads` continua em `useState` própria (mesmo padrão de `LeadDetailPage.tsx`,
   * `prevLeadsData`) porque `handleCreated` grava o resultado direto, sem esperar refetch.
   */
  const leadsQuery = useAsyncData<LeadDto[]>(
    () =>
      listLeads(
        showArchived,
        customFieldFilterId || undefined,
        customFieldFilterValue || undefined,
      ),
    [showArchived, customFieldFilterId, customFieldFilterValue],
  );
  const [leads, setLeads] = useState<LeadDto[]>([]);
  const [prevLeadsData, setPrevLeadsData] = useState(leadsQuery.data);
  if (leadsQuery.data !== prevLeadsData) {
    setPrevLeadsData(leadsQuery.data);
    setLeads(leadsQuery.data ?? []);
  }
  const loading = leadsQuery.loading;

  function handleCreated(lead: LeadDto) {
    setLeads((current) => [lead, ...current]);
  }

  function openLead(lead: LeadDto) {
    if (lead.convertedOpportunityId) {
      void navigate({
        to: "/app/opportunities/$opportunityId",
        params: { opportunityId: lead.convertedOpportunityId },
      });
      return;
    }
    void navigate({ to: "/app/leads/$leadId", params: { leadId: lead.id } });
  }

  const query = searchQuery.trim().toLowerCase();
  const filteredLeads = query
    ? leads.filter(
        (lead) =>
          (lead.contactName ?? "").toLowerCase().includes(query) ||
          lead.channelHandle.toLowerCase().includes(query) ||
          (lead.message ?? "").toLowerCase().includes(query),
      )
    : leads;

  /** U-CRMB-22-LISTA (dono 09/11/2026) — uma coluna por campo `showInList`, valor já formatado em label pelo backend (`loadCustomFieldListColumns`). */
  const customFieldListColumns: ColumnDef<LeadDto>[] = (customFieldDefinitions ?? [])
    .filter((definition) => definition.showInList)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((definition) => ({
      id: `custom:${definition.id}`,
      header: definition.label,
      accessorFn: (lead) => lead.customFields[definition.id] ?? "—",
    }));

  const columns: ColumnDef<LeadDto>[] = [
    {
      id: "contato",
      header: "Contato / canal",
      accessorFn: (lead) => lead.contactName ?? lead.channelHandle,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <button
            type="button"
            className="relative -my-[5px] py-[5px] text-left font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={(event) => {
              event.stopPropagation();
              openLead(row.original);
            }}
          >
            {row.original.contactName ?? "Contato não identificado"}
          </button>
          <span className="type-aux text-text-muted">{row.original.channelHandle}</span>
          <ArchivedBadge archivedAt={row.original.archivedAt} />
        </div>
      ),
    },
    {
      id: "origem",
      header: "Origem",
      accessorFn: (lead) => LEAD_ORIGIN_LABEL[lead.origin] ?? lead.origin,
    },
    {
      id: "mensagem",
      header: "Mensagem",
      accessorFn: (lead) => lead.message ?? "",
      cell: ({ getValue }) => (
        <span className="line-clamp-1 text-text-muted">{getValue<string>() || "—"}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessorFn: (lead) => lead.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      id: "pontuacao",
      header: "Pontuação",
      accessorFn: (lead) => lead.score,
      cell: ({ row }) => {
        const lead = row.original;
        return (
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-text">{lead.score}</span>
            <span className="text-text-muted">·</span>
            <Badge variant={SCORE_SEVERITY_VARIANT[lead.scoreSeverity]}>
              {SCORE_FAIXA_LABEL[lead.scoreSeverity]}
            </Badge>
            <ScoreInfoPopover
              trigger={
                <button
                  type="button"
                  onClick={(event) => event.stopPropagation()}
                  className="relative flex h-4 w-4 items-center justify-center rounded-full after:absolute after:-inset-[5px] after:content-[''] border border-border-strong font-mono text-[10px] font-semibold text-text-muted hover:text-text"
                >
                  i
                </button>
              }
              triggerLabel={`Sobre a pontuação parcial de ${lead.contactName ?? lead.channelHandle}`}
              text={SCORE_LIMITATION_TEXT}
            />
          </div>
        );
      },
    },
    {
      id: "responsavel",
      header: "Responsável",
      accessorFn: (lead) => lead.ownerName ?? "—",
    },
    {
      id: "convertido",
      header: "Convertido em",
      accessorFn: (lead) => (lead.status === "convertido" ? (lead.convertedCompanyName ?? "") : ""),
      cell: ({ row }) =>
        row.original.status === "convertido" && row.original.convertedCompanyName ? (
          <span className="font-medium text-accent">{row.original.convertedCompanyName}</span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      id: "criado",
      header: "Criado em",
      accessorFn: (lead) => lead.createdAt,
      cell: ({ row }) => (
        <span className="text-text-muted">{formatEventDateTime(row.original.createdAt)}</span>
      ),
    },
    ...customFieldListColumns,
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "Arquivamento",
      enableSorting: false,
      accessorFn: (lead) => (lead.archivedAt ? "1" : "0"),
      cell: ({ row }) => {
        const lead = row.original;
        const rotulo = lead.contactName ?? lead.channelHandle;
        if (lead.archivedAt) {
          if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
          return (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(lead.id, rotulo, "unarchive");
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
              archiveAction.request(lead.id, rotulo, "archive");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
          >
            Arquivar
          </button>
        );
      },
    },
  ];

  const contagem = leads.length;
  const rotuloDeContagem = contagem === 1 ? "lead" : "leads";

  usePageChrome({
    subtitle: loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`,
    actions: (
      <>
        <Link
          to="/app/leads/licitacoes"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
        >
          Licitações
        </Link>
        <Link
          to="/app/leads/fornecedores"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
        >
          Fornecedores
        </Link>
        <ExportarCsvDaLista
          base="leads"
          filtros={{
            incluirArquivadas: showArchived,
            campoPersonalizadoId: customFieldFilterId,
            campoPersonalizadoValor: customFieldFilterValue,
          }}
        />
        <CreateLeadDialog onCreated={handleCreated} />
      </>
    ),
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            aria-label="Buscar leads"
            placeholder="Buscar por contato, canal ou mensagem…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 pl-7 font-sans text-xs text-text focus:border-accent"
          />
        </div>
        <select
          aria-label="Filtrar por campo personalizado"
          value={customFieldFilterId}
          onChange={(event) => {
            setCustomFieldFilterId(event.target.value);
            setCustomFieldFilterValue("");
          }}
          className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        >
          <option value="">Campo personalizado: nenhum</option>
          {(customFieldDefinitions ?? [])
            .filter((definition) => definition.showInFilter)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map((definition) => (
              <option key={definition.id} value={definition.id}>
                {definition.label}
              </option>
            ))}
        </select>
        {customFieldFilterId
          ? (() => {
              const definition = (customFieldDefinitions ?? []).find(
                (candidate) => candidate.id === customFieldFilterId,
              );
              return definition ? (
                <CustomFieldFilterValueInput
                  definition={definition}
                  value={customFieldFilterValue}
                  onChange={setCustomFieldFilterValue}
                />
              ) : null;
            })()
          : null}
        <ArchiveFilterToggle
          checked={showArchived}
          onChange={setShowArchived}
          id="mostrar-arquivados-leads"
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
      ) : leadsQuery.error ? (
        <InlineError
          message={mensagemDeCarregamento(leadsQuery.error, "os leads")}
          variant="banner"
        />
      ) : leads.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhum lead cadastrado ainda</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Leads aparecem aqui assim que forem criados ou recebidos por um canal integrado.
          </p>
          <div className="pt-2">
            <CreateLeadDialog onCreated={handleCreated} triggerLabel="Cadastrar primeiro lead" />
          </div>
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Nenhum resultado para a busca</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Ajuste o termo buscado ou limpe a busca.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
            >
              Limpar busca
            </button>
          </div>
        </div>
      ) : (
        <LeadTable columns={columns} rows={filteredLeads} onRowClick={openLead} />
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => leadsQuery.refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`), Fase 3 — mesma
 * técnica de `OpportunityTable` em `OpportunitiesPage.tsx` (Fase 2-B): ordenação por coluna e
 * paginação (mesmo `pageSize` que a página já passava, 20), sem `selectable`/alinhamento por
 * coluna — esta tabela nunca usou seleção de linha nem coluna numérica à direita.
 */
function LeadTable({
  columns,
  rows,
  onRowClick,
}: {
  columns: ColumnDef<LeadDto>[];
  rows: LeadDto[];
  onRowClick: (row: LeadDto) => void;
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
          <caption className="sr-only">Leads</caption>
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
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
                      className="h-9 whitespace-nowrap border-b border-border px-2.5 text-left type-th text-text-muted"
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          /*
                           * doc 19 Fase 7: o alvo de toque é a altura do cabeçalho, não a
                           * altura da palavra (mínimo 24px, WCAG 2.5.8). `-my` anula o vão
                           * que o `h-9` do `<th>` já reserva, para o cabeçalho não crescer.
                           */
                          className="-my-2 inline-flex h-9 items-center gap-1 font-mono text-text-muted hover:text-text"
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
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      data-rotulo={rotuloDoCartao(cell.column, "contato")}
                      className={`h-9 px-2.5 text-text ${cartoes.celula}`}
                    >
                      {celula(cell)}
                    </td>
                  ))}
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
