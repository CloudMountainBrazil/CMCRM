import { useState, type ReactNode } from "react";
import { ExternalLink, Mail, Phone } from "lucide-react";
import type { ColumnDef, RowSelectionState, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { PersonListItemDto } from "../../api/people.js";
import {
  decisionRoleLabel,
  influenceBadge,
  relationshipStrengthLabel,
  stanceBadge,
  type BadgeVariant,
} from "../people/format.js";

/*
 * Fase 3 do refactor de interface: classes Tailwind inline, sem o pacote `design-system` —
 * `Badge` e `DataTable` ficam locais a este módulo (mesma reimplementação já portada em
 * `CompaniesPage.tsx`/`CompanyTable`, aqui sem seleção de linha, que esta tabela não usa).
 */

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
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

/**
 * Reimplementação local do `DataTable` do pacote compartilhado — ordenação por coluna e
 * paginação (`pageSize` 10, mesmo default do pacote). Sem `selectable`: nenhuma tabela desta
 * aba precisa de seleção em massa.
 */
function DataTable<TData>({
  columns,
  data,
  getRowId,
  onRowClick,
  caption,
}: {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId: (row: TData) => string;
  onRowClick: (row: TData) => void;
  caption: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const table = useReactTable({
    data,
    columns,
    state: { sorting, rowSelection },
    getRowId,
    onSortingChange: setSorting,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  const rows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className="w-full border-collapse font-sans text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sortState = header.column.getIsSorted();
                  // Coluna sem rótulo não é ordenável (doc 19 Fase 7) — não há caso aqui, mas a
                  // guarda é a mesma do `DataTable` removido.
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
                      className="h-9 whitespace-nowrap border-b border-border px-2.5 text-left text-[11px] font-mono font-semibold uppercase tracking-[0.05em] text-text-muted"
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          className="-my-2 inline-flex h-9 items-center gap-1 font-mono uppercase tracking-[0.05em] text-text-muted hover:text-text"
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
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-6 text-center text-text-muted">
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                // `role="row"` é o padrão implícito de `<tr>`: não sobrescrever para "button"
                // invalidaria a cadeia ARIA que os `<td>` filhos precisam para `role="cell"`.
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
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="h-9 px-2.5 text-text">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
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
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-semibold text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Anterior
            </button>
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-semibold text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Próxima
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Aba **Pessoas** da ficha da empresa (doc 14 §2 Fase 4, escopos 5 e 6).
 *
 * O achado do escopo: esta aba mostrava **nome e cargo**, e nada mais — descartando e-mail,
 * telefone, departamento e influência que **já vinham** da API. Era uma lista de botões, não
 * uma tabela.
 *
 * Passa a usar o mesmo `DataTable` da página de Pessoas (mesmo componente, mesma leitura,
 * mesma ordenação) e a mostrar o que a empresa realmente precisa para trabalhar a conta:
 * quem é, como falar com a pessoa, que peso ela tem na decisão e de que lado ela está.
 *
 * ### Por que contato fica numa coluna só
 * E-mail e telefone são arrays e a maioria dos contatos tem no máximo um de cada. Duas colunas
 * dedicadas ficariam vazias na maior parte das linhas e roubariam a largura de que o cargo
 * precisa. Uma coluna "Contato" com ícone por canal densifica sem esconder.
 */
export function CompanyPeopleTable({
  people,
  onOpen,
}: {
  people: PersonListItemDto[];
  onOpen: (personId: string) => void;
}) {
  const columns: ColumnDef<PersonListItemDto>[] = [
    {
      id: "pessoa",
      header: "Pessoa",
      cell: ({ row }) => {
        const person = row.original;
        return (
          <div className="flex flex-col">
            <span className="font-semibold text-text">{person.name}</span>
            <span className="text-[11px] text-text-muted">
              {[person.title, person.department].filter(Boolean).join(" · ") || "—"}
            </span>
          </div>
        );
      },
    },
    {
      id: "contato",
      header: "Contato",
      cell: ({ row }) => {
        const person = row.original;
        const email = person.emails[0] ?? null;
        const phone = person.phones[0] ?? null;
        if (!email && !phone && !person.linkedinUrl) {
          return <span className="text-[11px] text-text-muted">—</span>;
        }
        return (
          <div className="flex flex-col gap-0.5 text-[11px]">
            {email ? (
              <a
                href={`mailto:${email}`}
                className="flex items-center gap-1 text-accent hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                <Mail aria-hidden className="h-3 w-3 shrink-0" />
                <span className="truncate">{email}</span>
              </a>
            ) : null}
            {phone ? (
              <span className="flex items-center gap-1 text-text-muted">
                <Phone aria-hidden className="h-3 w-3 shrink-0" />
                {phone}
              </span>
            ) : null}
            {person.linkedinUrl ? (
              <a
                href={person.linkedinUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center gap-1 text-accent hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                <ExternalLink aria-hidden className="h-3 w-3 shrink-0" />
                LinkedIn
              </a>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "papel",
      header: "Papel na decisão",
      cell: ({ row }) => (
        <div className="flex flex-col text-[11px]">
          {/**
           * Um "—" logo acima do nível de decisão real (o caso mais comum: a fonte trouxe
           * `nivelDecisao` e ninguém classificou o papel ainda) só polui — visto na captura.
           * Havendo nível, ele é a informação; o travessão volta quando não há nada.
           */}
          {row.original.decisionRole || !row.original.decisionLevel ? (
            <span className="text-text">{decisionRoleLabel(row.original.decisionRole)}</span>
          ) : null}
          {/* Nível cru da fonte — vocabulário da Econodata, exibido como veio. */}
          {row.original.decisionLevel ? (
            <span className="uppercase tracking-wide text-text-muted">
              {row.original.decisionLevel}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: "influencia",
      header: "Influência",
      cell: ({ row }) => {
        const badge = influenceBadge(row.original.influence, { short: true });
        return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : <span>—</span>;
      },
    },
    {
      id: "postura",
      header: "Postura",
      cell: ({ row }) => {
        const badge = stanceBadge(row.original.stance);
        return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : <span>—</span>;
      },
    },
    {
      id: "relacao",
      header: "Relação",
      cell: ({ row }) => (
        <span className="text-[11px] text-text-muted">
          {relationshipStrengthLabel(row.original.relationshipStrength, { short: true }) ?? "—"}
        </span>
      ),
    },
    {
      id: "origem",
      header: "Origem do dado",
      cell: ({ row }) => {
        const person = row.original;
        if (!person.enrichmentSource) {
          return <span className="text-[11px] text-text-muted">Cadastro manual</span>;
        }
        const observed = person.enrichmentObservedAt
          ? new Date(person.enrichmentObservedAt).toLocaleDateString("pt-BR")
          : null;
        return (
          <span className="text-[11px] text-text-muted">
            {person.enrichmentSource === "econodata" ? "Econodata" : person.enrichmentSource}
            {/* Data em que a FONTE observou, não a da nossa consulta — o contrato traz `dataDado`. */}
            {observed ? ` · ${observed}` : ""}
          </span>
        );
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={people}
      getRowId={(person) => person.id}
      onRowClick={(person) => onOpen(person.id)}
      caption={`Contatos vinculados a esta empresa (${people.length})`}
    />
  );
}
