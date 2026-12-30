import { InputNumero } from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";
import { celula } from "../../shared/celula.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useNavigate } from "@tanstack/react-router";
import { Select as RadixSelect } from "radix-ui";
import type { ColumnDef, RowSelectionState, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { ApiError } from "../../api/client.js";
import {
  getCompaniesSummary,
  listCompanies,
  updateCompany,
  type CompaniesSummaryDto,
  type CompanyDetailDto,
  type CompanyListItemDto,
} from "../../api/companies.js";
import { deltaDeCompletude, deltaDeContagem, serieOuNada } from "../../api/trends.js";
import { isIrregularRegistration, runEnrichment } from "../../api/enrichment.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { CreateCompanyDialog } from "./CreateCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";
import { ImportCompaniesDialog } from "./ImportCompaniesDialog.js";
import { formatEventDate } from "../../shared/datetime.js";
import { useResumoDeFaixa } from "../../shared/useResumoDeFaixa.js";
import {
  CustomFieldFilterValueInput,
  useCustomFieldDefinitions,
} from "../../shared/CustomFieldsSection.js";
import {
  formatCount,
  formatPercentFromPoints,
  formatPercentFromRatio,
} from "../../shared/number.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { avisoDeEscopoProprio } from "../../shell/escopoProprio.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

const ALL_FILTER = "todos";
/** ES1 — opção "Sem responsável" do filtro de dono; vai ao backend como `semDono=true`. */
export const SEM_RESPONSAVEL_FILTER = "sem-responsavel";

/**
 * I1 (17/11/2026) — o botão "Ver todas" do card "Contas sem dono" do Meu Dia navega para
 * `/app/companies?semDono=true`. O filtro "Sem responsável" lê e escreve esse parâmetro (mesmo
 * idioma de `?q=`/`?view=` em `OpportunitiesPage`): abrir o link já chega filtrado, e o filtro
 * escolhido na tela fica copiável na barra de endereço.
 */
function readOwnerFilterFromUrl(): string {
  return new URLSearchParams(window.location.search).get("semDono") === "true"
    ? SEM_RESPONSAVEL_FILTER
    : ALL_FILTER;
}

/**
 * CMCRM-F4-002 (QA F4, reteste R2): o Radix Select reserva `value=""` pra representar "nada
 * selecionado" -- o gatilho fechado ignorava o `children` de `RadixSelect.Value` e caía no
 * placeholder (em branco) em vez do rótulo do próprio item "Campo personalizado: nenhum", que
 * só aparecia dentro do menu aberto. Mesma saída que `ALL_FILTER` já usa pros outros Select
 * desta tela (nenhum deles passa "" como value).
 */
export const NENHUM_CAMPO_PERSONALIZADO = "nenhum";

/**
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já aplicada a `PeoplePage.tsx` (a outra metade
 * desta faixa de completude, ver comentário mais abaixo) e a `pages/pipeline/ui.tsx`.
 * `SectionCard`/`KpiRow`/`KpiCard`/`Sparkline`/`Badge`/`Select` ficam locais a este módulo,
 * com só o que `CompaniesPage` consome. A seleção em massa (`selectable`) é NOVA aqui — nenhuma
 * tabela portada até esta fase precisava de `Checkbox`/linha selecionável, por isso
 * `CompanyTable` porta essa parte direto de `DataTable.tsx` do pacote (troca o raio antigo do pacote
 * por rounded-lg), em vez de reusar a tabela mais simples que as outras telas já têm.
 */

const PAGE_FRAME = "flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8";

export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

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
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/**
 * Obra F2 C4 — mesmo mapeamento de `purchasingPowerBadge`/`purchasingPowerLabel` em
 * `AccountIntelligencePanel.tsx`, copiado em vez de importado: aquele arquivo não exporta as
 * duas funções (são locais ao módulo), e `BadgeVariant` deste arquivo é um tipo próprio —
 * importar de lá puxaria o `Badge`/`BadgeVariant` errado para esta tabela.
 */
type PurchasingPowerLevel = "alto" | "medio" | "baixo";

function purchasingPowerBadgeVariant(level: PurchasingPowerLevel): BadgeVariant {
  if (level === "alto") return "success";
  if (level === "medio") return "warning";
  return "inactive";
}

function purchasingPowerLabel(level: PurchasingPowerLevel): string {
  if (level === "alto") return "Alto";
  if (level === "medio") return "Médio";
  return "Baixo";
}

export interface SelectOption {
  value: string;
  label: string;
}

/** Select — mesma anatomia do `Select` do pacote compartilhado, `radix-ui` direto. */
export function Select({
  id,
  value,
  onValueChange,
  options,
  "aria-label": ariaLabel,
  className,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  "aria-label"?: string;
  className?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        className={`flex h-[34px] items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent ${className ?? ""}`}
      >
        <RadixSelect.Value />
        <RadixSelect.Icon>
          <ChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-sm"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function ChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Cartão de bloco — porta de `SectionCard.tsx`, com a prop de densidade (`pages/admin/ui.tsx`
 * já porta a mesma coisa): a faixa de completude usa `compacta`, igual às outras telas desta
 * fase, e a barra de seleção em massa reusa o mesmo cartão sem título.
 */
function SectionCard({
  title,
  description,
  density = "confortavel",
  actions,
  children,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  density?: "confortavel" | "compacta";
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const padding = density === "compacta" ? "px-3 py-2.5" : "px-4 py-3.5";
  const hasHead = Boolean(title || description || actions);
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      {hasHead ? (
        <div className={`flex flex-wrap items-start justify-between gap-3 ${padding} pb-0`}>
          <div className="min-w-0">
            {title ? <h2 className="type-card-title text-text">{title}</h2> : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] type-aux text-text-soft">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`${padding} ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/** Estado vazio — porta de `EmptyState.tsx`, com a ação (uma ou mais) que esta tela sempre oferece. */
function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">{action}</div>
      ) : null}
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

const SPARKLINE_HEIGHT = 22;
/** Abaixo de 3 pontos não há forma para traçar — ver `serieOuNada` em `api/trends.ts`. */
const SPARKLINE_MIN_POINTS = 3;

/**
 * Série curta do indicador — porta de `Sparkline.tsx`, só o traço (sem `StatTile`/`MeterTile`).
 *
 * Defeito medido (dono, 13/10): o `viewBox="0 0 64 22"` com `preserveAspectRatio="none"`
 * esticava para `w-full` (~400px no cartão real) — eixo X escalado ~6x mais que o eixo Y,
 * achatando a inclinação real da série (uma alta forte parecia quase reta). Medindo a
 * largura real do contêiner (`ResizeObserver`, com leitura síncrona inicial em
 * `useLayoutEffect` para não piscar) e usando essa largura em PX como `viewBox`, 1 unidade
 * de X passa a valer 1px, igual ao eixo Y — sem escala assimétrica, sem distorção.
 */
function Sparkline({ points }: { points: number[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Série curta não é tendência — dois pontos só traçam uma reta entre dois valores
  // quaisquer (ver `serieOuNada`, mesmo limite, defesa em profundidade aqui).
  if (points.length < SPARKLINE_MIN_POINTS) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Série constante não tem variação para desenhar — sem esta guarda o fallback nivelaria
  // todo ponto na mesma altura, uma linha reta que o olho lê como "cartão cheio" sem motivo.
  if (max === min) return null;
  const range = max - min;
  // `width || 1` so no quadro de 1px antes da primeira medição (useLayoutEffect já evita
  // isso na prática, mas protege contra divisão por zero se o ref ainda não montou).
  const w = width || 1;
  const stepX = w / (points.length - 1 || 1);
  const coords = points.map((value, index) => {
    const x = index * stepX;
    const y = SPARKLINE_HEIGHT - 2 - ((value - min) / range) * (SPARKLINE_HEIGHT - 4);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const headCoords = coords.slice(-3).join(" ");
  const lastCoord = coords.at(-1)!;
  return (
    <div ref={containerRef} className="mt-0.5 w-full">
      {width > 0 ? (
        <svg
          className="h-[22px] w-full"
          viewBox={`0 0 ${w} ${SPARKLINE_HEIGHT}`}
          aria-hidden="true"
        >
          <polyline
            points={coords.join(" ")}
            fill="none"
            stroke="var(--neutral-300)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={headCoords}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx={Number(lastCoord.split(",")[0])}
            cy={Number(lastCoord.split(",")[1])}
            r="2.5"
            fill="var(--accent)"
            stroke="var(--surface)"
            strokeWidth="1.5"
          />
        </svg>
      ) : null}
    </div>
  );
}

/** Cartão de KPI — porta de `KpiCard.tsx`, com só o que esta faixa consome. */
function KpiCard({
  label,
  value,
  scale,
  delta,
  caption,
  sparklinePoints,
}: {
  label: string;
  value: string;
  scale?: string;
  delta?: { text: string; trend: "positivo" | "negativo" | "neutro" };
  caption?: string;
  sparklinePoints?: number[];
}) {
  const deltaTrendClasses: Record<"positivo" | "negativo" | "neutro", string> = {
    positivo: "text-success",
    negativo: "text-danger",
    neutro: "text-text-muted",
  };
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm">
      <span className="font-sans text-xs font-medium text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-sans text-lg font-semibold text-text tabular-nums">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-xs font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span className={`font-sans text-xs font-semibold ${deltaTrendClasses[delta.trend]}`}>
            {delta.text}
          </span>
        ) : null}
      </div>
      {caption ? <span className="font-sans type-aux text-text-muted">{caption}</span> : null}
      {sparklinePoints ? <Sparkline points={sparklinePoints} /> : null}
    </div>
  );
}

/** Faixa de cartões de KPI — porta de `KpiRow.tsx`. */
function KpiRow({ columns = 4, children }: { columns?: 2 | 3 | 4; children: ReactNode }) {
  const columnClasses: Record<2 | 3 | 4, string> = {
    2: "grid-cols-2",
    3: "grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
  };
  return <div className={`grid gap-2.5 ${columnClasses[columns]}`}>{children}</div>;
}

/**
 * Checkbox animado — porta de `Checkbox.tsx` do pacote compartilhado (mesma anatomia, mesmo
 * achado de acessibilidade do `<input>` sobreposto por `opacity-0` em vez de `display:none`).
 * Único consumidor desta tela: a seleção em massa da tabela, por isso fica local em vez de
 * reexportado — nenhuma outra célula desta tela usa checkbox.
 */
const CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CIRCLE_LENGTH = 50.27; // 2·π·8, raio do círculo reconstruído
const CHECK_LENGTH = 22;
const CHECK_HIDDEN_OFFSET = 66;
const CHECK_VISIBLE_OFFSET = 42;

function Checkbox({
  checked,
  onChange,
  onClick,
  "aria-label": ariaLabel,
  ref,
}: {
  checked: boolean;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: MouseEvent<HTMLInputElement>) => void;
  "aria-label"?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <span className="group relative inline-flex h-[18px] w-[18px] flex-shrink-0">
      <input
        ref={ref}
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        onChange={onChange}
        onClick={onClick}
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0"
      />
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full">
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={`relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors ${checked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent"}`}
        >
          <path
            d={CIRCLE_PATH}
            style={{
              strokeDasharray: CIRCLE_LENGTH,
              strokeDashoffset: checked ? CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECK_LENGTH,
              strokeDashoffset: checked ? CHECK_VISIBLE_OFFSET : CHECK_HIDDEN_OFFSET,
              transition: checked
                ? "stroke-dashoffset 0.2s linear 0.15s"
                : "stroke-dashoffset 0.2s linear",
            }}
          />
        </svg>
      </span>
    </span>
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

const SELECT_COLUMN_ID = "__select";

/**
 * Reimplementação local da tabela do pacote compartilhado (`DataTable.tsx`), Fase 3 — ordenação
 * por coluna, paginação (`pageSize` 20) e, diferente das demais tabelas já portadas, seleção de
 * linha (`selectable`/`onSelectionChange`): a atribuição de responsável em massa precisa dela.
 */
function CompanyTable({
  columns,
  rows,
  onRowClick,
  selectable = false,
  onSelectionChange,
}: {
  columns: ColumnDef<CompanyListItemDto>[];
  rows: CompanyListItemDto[];
  onRowClick: (row: CompanyListItemDto) => void;
  selectable?: boolean;
  onSelectionChange?: (rows: CompanyListItemDto[]) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const allColumns: ColumnDef<CompanyListItemDto>[] = selectable
    ? [
        {
          id: SELECT_COLUMN_ID,
          size: 32,
          header: ({ table }) => (
            <Checkbox
              aria-label="Selecionar todas as linhas"
              checked={table.getIsAllRowsSelected()}
              ref={(el) => {
                if (el)
                  el.indeterminate = table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected();
              }}
              onChange={table.getToggleAllRowsSelectedHandler()}
              onClick={(event) => event.stopPropagation()}
            />
          ),
          cell: ({ row }) => (
            <Checkbox
              aria-label={`Selecionar linha ${row.index + 1}`}
              checked={row.getIsSelected()}
              onChange={row.getToggleSelectedHandler()}
              onClick={(event) => event.stopPropagation()}
            />
          ),
        },
        ...columns,
      ]
    : columns;

  const table = useReactTable({
    data: rows,
    columns: allColumns,
    state: { sorting, rowSelection },
    getRowId: (row) => row.id,
    enableRowSelection: selectable,
    onSortingChange: setSorting,
    onRowSelectionChange: (updater) => {
      setRowSelection((old) => {
        const next = typeof updater === "function" ? updater(old) : updater;
        if (onSelectionChange) {
          const selectedRows = table
            .getCoreRowModel()
            .flatRows.filter((row) => next[row.id])
            .map((row) => row.original);
          onSelectionChange(selectedRows);
        }
        return next;
      });
    },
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
          <caption className="sr-only">Empresas</caption>
          <thead className={cartoes.cabecalho}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * doc 19 Fase 7: coluna SEM rótulo não é ordenável — a coluna de seleção e a
                   * de "Enriquecer" estão nesse caso; a guarda é a mesma do `DataTable` removido.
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
                  colSpan={allColumns.length}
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

/** Botão secundário/discreto — as únicas duas variantes que esta tela usa fora dos diálogos. */
function ActionButton({
  variant = "secondary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "secondary" | "ghost" }) {
  const variantClasses =
    variant === "ghost"
      ? "border-transparent bg-transparent text-accent hover:bg-mist"
      : "border-border-strong bg-surface text-text hover:bg-neutral-100";
  // regra: se o chamador ja pede type-button-sm, a peca nao soma o type-button da base — as
  // duas utilities coexistindo deixavam o botao pequeno preso na familia mono do type-button.
  const isSmall = className?.includes("type-button-sm") ?? false;
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 ${isSmall ? "" : "type-button"} transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${variantClasses} ${className ?? ""}`}
      {...props}
    />
  );
}

/**
 * doc 19 Fase 6 (leva 1) fixou QUAIS campos a faixa mede: CNPJ (sem ele não há enriquecimento
 * nem nota fiscal), responsável (sem ele ninguém cobra) e enriquecimento (a Fase 4 do doc 14
 * trouxe os campos e ninguém nunca mediu de quantas empresas eles estão preenchidos).
 *
 * doc 21 Fase 2 mudou DE ONDE eles saem. Eram `companies.filter(...)` sobre a lista já
 * carregada — e `GET /companies` corta em `.limit(500)`, sem paginação. Numa organização com
 * mais de 500 empresas o denominador que a Fase 1 levou para a `scale` ("412 de 900") virava
 * silenciosamente "de 500": número errado com cara de exato, exatamente na linha que existe
 * para tornar o percentual acionável. `GET /companies/summary` conta no banco, e a mesma
 * requisição já traz o período anterior e a série — que não existiam de jeito nenhum aqui,
 * porque a lista carregada não tem passado.
 */

/**
 * Empresas (Fase 2, doc 10 §3) — evolução real de `CompaniesPage.tsx` do protótipo (Gate
 * D): mesma tabela/posição de botões, agora dado real via `GET /companies` e busca real
 * (`?q=`, FTS + pg_trgm no backend — nunca `.filter()`/`.includes()` em memória, que era o
 * que o protótipo fazia e este critério de validação da fase proíbe explicitamente).
 * "Importar" e "+ Empresa" eram toasts/simulação fora de escopo no protótipo; aqui são
 * ações reais (`ImportCompaniesDialog`/`CreateCompanyDialog`).
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc22 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function CompaniesPage() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<CompanyListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [mostrarNoCelular, setMostrarNoCelular] = useState(false);
  const [segmentFilter, setSegmentFilter] = useState(ALL_FILTER);
  const [ownerFilter, setOwnerFilter] = useState(readOwnerFilterFromUrl);
  const [generation, setGeneration] = useState(0);
  const semDono = ownerFilter === SEM_RESPONSAVEL_FILTER;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (semDono) url.searchParams.set("semDono", "true");
    else url.searchParams.delete("semDono");
    window.history.replaceState(window.history.state, "", url);
  }, [semDono]);
  /**
   * Fase 4 do doc 14 (escopo 4) — filtros de enriquecimento. Diferente de Segmento/Responsável
   * (que filtram em memória a página já carregada), estes vão para o BACKEND: "empresas com
   * situação cadastral irregular" é uma pergunta de risco comercial e precisa varrer a base
   * inteira, não as 500 linhas que por acaso vieram.
   */
  const [registrationFilter, setRegistrationFilter] = useState(ALL_FILTER);
  const [enrichmentFilter, setEnrichmentFilter] = useState(ALL_FILTER);
  /**
   * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW/poder de compra comparáveis entre
   * contas. Mesma classe de `registrationFilter`/`enrichmentFilter`: vai para o BACKEND
   * (`account_intelligence_snapshots.sow_percent`/`purchasing_power_level`, migration 0093),
   * nunca filtro em memória sobre as 500 linhas que por acaso vieram.
   */
  const [sowFilter, setSowFilter] = useState(ALL_FILTER);
  const [sowMinInput, setSowMinInput] = useState("");
  const [sowMaxInput, setSowMaxInput] = useState("");
  const [purchasingPowerFilter, setPurchasingPowerFilter] = useState(ALL_FILTER);
  /** `${sortBy}:${sortDir}` — um único Select cobre as 4 combinações + "padrão" sem duplicar estado. */
  const [sortOption, setSortOption] = useState(ALL_FILTER);
  const [selectedCompanies, setSelectedCompanies] = useState<CompanyListItemDto[]>([]);
  const [bulkOwnerId, setBulkOwnerId] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [orgUsers, setOrgUsers] = useState<UserDto[]>([]);
  /**
   * Feedback do dono (F03, doc 21): "onde está o botão de enriquecer a empresa para
   * acionamento manual?". Ele existia só na ficha da empresa, e lá aparece desabilitado
   * quando falta o CNPJ — que é o caso das cinco empresas da carteira dele. Da lista, onde
   * ele procurou, não havia acionamento nenhum: só o filtro e a coluna "Enriquecida em".
   *
   * Guarda o id da empresa cujo enriquecimento está em curso (um por vez, porque a cota é
   * compartilhada e disparar em rajada esgotaria a do dia) e o erro da última tentativa.
   */
  const [enriquecendoId, setEnriquecendoId] = useState<string | null>(null);
  const [erroDeEnriquecimento, setErroDeEnriquecimento] = useState<string | null>(null);
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  /** U-CRMB-22-LISTA (dono 09/11/2026) — coluna/filtro de lista por campo personalizado. */
  const customFieldDefinitions = useCustomFieldDefinitions("company");
  const [customFieldFilterId, setCustomFieldFilterId] = useState(NENHUM_CAMPO_PERSONALIZADO);
  const [customFieldFilterValue, setCustomFieldFilterValue] = useState("");
  const archiveAction = useArchiveAction(updateCompany);
  const shellUser = useShellData().user;
  const isOrgAdmin = shellUser?.role === "org_admin";
  // CMCRM-018 (QA F4, 10/11/2026): "Arquivar" e "Enriquecer" ficavam ativos para o
  // Visualizador, que só descobria a recusa no 403 do `BusinessWriteGuard` depois de clicar.
  const podeEscrever = temCapacidade(shellUser, "business.write");

  useEffect(() => {
    listUsers()
      .then(setOrgUsers)
      .catch(() => setOrgUsers([]));
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — a busca real
   * (FTS/pg_trgm no backend) é debounced em 250ms (`setTimeout`); disparar a cada tecla
   * sobrecarregaria o backend. O hook genérico não tem noção de debounce; embuti-lo aqui
   * exigiria um segundo estado "debounced" atualizado por outro efeito — trocaria uma
   * ocorrência da regra por duas.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      const sowMin =
        sowFilter === "faixa" && sowMinInput.trim() ? lerNumero(sowMinInput) : undefined;
      const sowMax =
        sowFilter === "faixa" && sowMaxInput.trim() ? lerNumero(sowMaxInput) : undefined;
      const [sortBy, sortDir] =
        sortOption === ALL_FILTER ? [undefined, undefined] : sortOption.split(":");
      listCompanies(
        searchQuery,
        {
          irregular: registrationFilter === "irregular",
          enrichment: enrichmentFilter === ALL_FILTER ? undefined : enrichmentFilter,
          includeArchived: showArchived,
          sowSemEstimativa: sowFilter === "sem_estimativa",
          sowMin: Number.isFinite(sowMin) ? sowMin : undefined,
          sowMax: Number.isFinite(sowMax) ? sowMax : undefined,
          purchasingPowerSemEstimativa: purchasingPowerFilter === "sem_estimativa",
          purchasingPowerLevel:
            purchasingPowerFilter === ALL_FILTER || purchasingPowerFilter === "sem_estimativa"
              ? undefined
              : (purchasingPowerFilter as PurchasingPowerLevel),
          // CMCRM-F4-002: o backend exige os dois juntos (`customFieldValue é obrigatório
          // junto com customFieldId`) — só manda o par quando o valor já foi digitado,
          // em vez de consultar (e falhar com 400) no instante em que o campo é escolhido.
          customFieldId: customFieldFilterValue ? customFieldFilterId : undefined,
          customFieldValue: customFieldFilterValue || undefined,
          semDono,
        },
        sortBy
          ? { sortBy: sortBy as "sow" | "poder_compra", sortDir: sortDir as "asc" | "desc" }
          : undefined,
      ).then(
        (data) => {
          if (cancelled) return;
          setCompanies(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as empresas"));
          setLoading(false);
        },
      );
    }, 250); // debounce da busca real contra o backend (FTS não é filtro em memória — cada digitação aciona uma query real)
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [
    searchQuery,
    generation,
    registrationFilter,
    enrichmentFilter,
    showArchived,
    sowFilter,
    sowMinInput,
    sowMaxInput,
    purchasingPowerFilter,
    sortOption,
    customFieldFilterId,
    customFieldFilterValue,
    semDono,
  ]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  async function enriquecerAgora(company: CompanyListItemDto) {
    setEnriquecendoId(company.id);
    setErroDeEnriquecimento(null);
    try {
      await runEnrichment(company.id);
      refetch();
    } catch (err) {
      setErroDeEnriquecimento(
        err instanceof ApiError ? err.message : `Não foi possível enriquecer ${company.name}.`,
      );
    } finally {
      setEnriquecendoId(null);
    }
  }

  /*
   * Atribuição de responsável em massa (integração real do Checkbox do design-system,
   * doc12 §2) — sem endpoint de lote no contrato desta fase (`api/companies.ts` só tem
   * `updateCompany` por id), então N chamadas reais em paralelo, mesmo padrão de
   * tratamento de erro do `ConvertLeadDialog`/`LeadsPage` (sem toast em produção,
   * mensagem inline). Usa `listUsers()` (org toda) em vez do `ownerOptions` derivado da
   * própria listagem — achado real: `ownerOptions` só existe para quem JÁ tem uma empresa
   * atribuída (nenhuma tela de produção seta `ownerUserId` hoje), então numa organização
   * sem nenhum dono ainda atribuído o dropdown de atribuição ficaria sempre vazio.
   */
  async function handleBulkAssignOwner() {
    if (!bulkOwnerId) return;
    setAssigning(true);
    setBulkError(null);
    // ES1: `allSettled`, não `Promise.all` — uma conta recusada (403: já tem dono e o perfil não
    // tem `companies.owner.reassign`; 422: dono inativo) não pode esconder as que foram gravadas.
    const results = await Promise.allSettled(
      selectedCompanies.map((company) => updateCompany(company.id, { ownerUserId: bulkOwnerId })),
    );
    const recusadas = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    const atribuidas = results.length - recusadas.length;
    if (recusadas.length === 0) {
      setSelectedCompanies([]);
      setBulkOwnerId("");
    } else {
      const motivo = recusadas[0]?.reason;
      const detalhe = motivo instanceof ApiError ? ` Motivo: ${motivo.message}` : "";
      setBulkError(`${atribuidas} atribuídas, ${recusadas.length} recusadas.${detalhe}`);
    }
    if (atribuidas > 0) refetch();
    setAssigning(false);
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
  const segmentOptions = useMemo(
    () => Array.from(new Set(companies.map((company) => segmentLabel(company)))).sort(),
    [companies],
  );
  const ownerOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const company of companies) {
      if (company.ownerUserId && company.ownerName)
        seen.set(company.ownerUserId, company.ownerName);
    }
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [companies]);
  const filteredCompanies = companies.filter((company) => {
    const matchesSegment = segmentFilter === ALL_FILTER || segmentLabel(company) === segmentFilter;
    const matchesOwner =
      ownerFilter === ALL_FILTER ||
      (semDono ? company.ownerUserId === null : company.ownerUserId === ownerFilter);
    return matchesSegment && matchesOwner;
  });
  const filtersActive =
    segmentFilter !== ALL_FILTER ||
    ownerFilter !== ALL_FILTER ||
    registrationFilter !== ALL_FILTER ||
    enrichmentFilter !== ALL_FILTER ||
    sowFilter !== ALL_FILTER ||
    purchasingPowerFilter !== ALL_FILTER ||
    sortOption !== ALL_FILTER ||
    customFieldFilterId !== NENHUM_CAMPO_PERSONALIZADO;

  /**
   * `generation` também recarrega o resumo: criar, importar ou atribuir empresa muda os
   * contadores, e uma faixa que só se atualiza no F5 mente logo depois de uma ação do usuário.
   * Falha aqui esconde a faixa em vez de derrubar a lista — o mesmo princípio de bloco que o
   * Meu Dia adotou na Fase 1 do doc 19.
   */
  const carteira = useResumoDeFaixa<CompaniesSummaryDto>(getCompaniesSummary, generation);
  /*
   * doc 21 Fase 1 — o denominador é a `scale` do `KpiCard`, não a `caption`.
   *
   * Os três indicadores de completude já mostravam "412 de 900", mas na legenda: duas linhas
   * abaixo do número, na menor escala tipográfica do cartão. Quem lê "46%" precisa do absoluto
   * NO MESMO fôlego para decidir — 46% de 900 são 488 empresas a cadastrar, 46% de 13 são sete.
   * `scale` é o slot que o `KpiCard` tem exatamente para isso (`valor → escala`, o padrão que o
   * Meu Dia fixou na Fase 0 do doc 19), e renderiza colado ao valor.
   *
   * A legenda fica livre para o que ela é: contexto, não denominador.
   */
  const escala = (parte: number, total: number) => `${formatCount(parte)} de ${formatCount(total)}`;

  function clearFilters() {
    setSegmentFilter(ALL_FILTER);
    setOwnerFilter(ALL_FILTER);
    setRegistrationFilter(ALL_FILTER);
    setEnrichmentFilter(ALL_FILTER);
    setSowFilter(ALL_FILTER);
    setSowMinInput("");
    setSowMaxInput("");
    setPurchasingPowerFilter(ALL_FILTER);
    setSortOption(ALL_FILTER);
    setCustomFieldFilterId("");
    setCustomFieldFilterValue("");
  }

  /** U-CRMB-22-LISTA (dono 09/11/2026) — uma coluna por campo `showInList`, valor já formatado em label pelo backend (`loadCustomFieldListColumns`). */
  const customFieldListColumns: ColumnDef<CompanyListItemDto>[] = (customFieldDefinitions ?? [])
    .filter((definition) => definition.showInList)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((definition) => ({
      id: `custom:${definition.id}`,
      header: definition.label,
      accessorFn: (row) => row.customFields[definition.id] ?? "—",
    }));

  const columns: ColumnDef<CompanyListItemDto>[] = [
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-mist type-badge text-accent">
            {row.original.name
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </span>
          <button
            type="button"
            className="text-left font-semibold text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={(event) => {
              event.stopPropagation();
              navigate({ to: `/app/companies/${row.original.id}` });
            }}
          >
            {row.original.name}
          </button>
          <ArchivedBadge archivedAt={row.original.archivedAt} />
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
      cell: ({ row }) => (
        <span className="text-text-muted">
          {formatLastInteraction(row.original.lastInteractionAt)}
        </span>
      ),
    },
    { id: "proxima", header: "Próxima ação", accessorFn: (row) => row.nextAction ?? "—" },
    {
      /**
       * Fase 4 do doc 14 (escopo 4) — **situação cadastral na lista**, com destaque. Vender para
       * um CNPJ baixado ou inapto é risco de faturamento e de compliance; deixar isso só na
       * ficha significa descobrir depois de já ter trabalhado a conta. Por isso é uma coluna, e
       * por isso o irregular usa a variante de perigo em vez de um cinza discreto.
       */
      id: "situacao",
      header: "Situação cadastral",
      accessorFn: (row) => row.registrationStatus ?? "",
      cell: ({ row }) => {
        const status = row.original.registrationStatus;
        if (!status) return <span className="text-text-muted">—</span>;
        return isIrregularRegistration(status) ? (
          <Badge variant="danger">{status}</Badge>
        ) : (
          <span className="text-text-muted">{status}</span>
        );
      },
    },
    {
      id: "porte",
      header: "Porte / funcionários",
      accessorFn: (row) => row.headcount ?? 0,
      cell: ({ row }) => {
        const company = row.original;
        // Faixa mostrada como faixa: a Econodata deriva `headcount` do ponto médio quando não há
        // valor pontual, e "40 funcionários" a partir de "30 a 49" é precisão inventada.
        const range =
          company.headcountMin !== null &&
          company.headcountMax !== null &&
          company.headcountMin !== company.headcountMax
            ? `${company.headcountMin}–${company.headcountMax}`
            : company.headcount !== null
              ? String(company.headcount)
              : null;
        if (!range && !company.businessSize) return <span className="text-text-muted">—</span>;
        return (
          <div className="flex flex-col type-aux">
            {company.businessSize ? (
              <span className="text-text">{company.businessSize}</span>
            ) : null}
            {range ? <span className="text-text-muted">{range} funcionários</span> : null}
          </div>
        );
      },
    },
    {
      id: "enriquecida",
      header: "Enriquecida em",
      accessorFn: (row) => row.enrichedAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">{formatEventDate(row.original.enrichedAt)}</span>
      ),
    },
    {
      /**
       * Obra F2 C4 (decisão do dono C4-6, 29/10/2026) — SOW e poder de compra COMPARÁVEIS
       * entre contas, mesma linha de proveniência que `AccountIntelligencePanel.tsx` já exige
       * (data/confiança/marca de IA sempre visíveis ao lado do valor). `sowPercent`/
       * `purchasingPowerLevel` nulos (join sem linha OU sentinela "sem base" do agente) viram
       * o rótulo "sem estimativa" — NUNCA "0%"/um nível fabricado.
       */
      id: "estimativas",
      header: "SOW / Poder de compra",
      /*
       * Obra F2 UIF, achado 5 (revisão de interface independente, 29/10/2026): este cabeçalho
       * tinha ordenação própria em memória (TanStack, só a página carregada) COMPETINDO com o
       * seletor "Ordenar" abaixo da tabela, que já é o único caminho que implementa a decisão
       * do dono C4-6 (nulos sempre ao fim, nos dois sentidos, no banco inteiro —
       * `companies.service.ts`). Reimplementar a mesma regra aqui duplicaria regra de negócio
       * em dois lugares; por isso o cabeçalho perde a ordenação (`enableSorting: false`, mesmo
       * mecanismo já usado pela coluna "Enriquecer") e o seletor fica como único caminho.
       */
      enableSorting: false,
      accessorFn: (row) => row.sowPercent ?? "-1",
      cell: ({ row }) => {
        const company = row.original;
        const sowPercent = company.sowPercent === null ? null : Number(company.sowPercent);
        const hasAnyEstimate = sowPercent !== null || company.purchasingPowerLevel !== null;
        /*
         * Obra F2 UIF, achado 4: as duas colunas sem estimativa repetiam a mesma informação
         * ("não sei") duas vezes — a maioria das empresas sem nenhuma análise (ver
         * C4-retorno.md) via isso em toda linha. Sem estimativa nenhuma, uma linha só; com
         * qualquer uma das duas, mantém as duas linhas completas + proveniência, como antes.
         */
        if (!hasAnyEstimate) {
          return <span className="type-aux text-text-muted">Sem estimativa</span>;
        }
        return (
          <div className="flex flex-col gap-1 type-aux">
            <span className={sowPercent === null ? "text-text-muted" : "text-text"}>
              SOW: {sowPercent === null ? "Sem estimativa" : formatPercentFromPoints(sowPercent)}
            </span>
            {company.purchasingPowerLevel === null ? (
              <span className="text-text-muted">Poder de compra: sem estimativa</span>
            ) : (
              <Badge variant={purchasingPowerBadgeVariant(company.purchasingPowerLevel)}>
                {purchasingPowerLabel(company.purchasingPowerLevel)}
              </Badge>
            )}
            <span className="text-text-muted">
              {[
                company.aiConfidence !== null
                  ? `confiança ${formatPercentFromRatio(Number(company.aiConfidence))}`
                  : null,
                company.aiGeneratedAt ? formatEventDate(company.aiGeneratedAt) : null,
                "Gerado por IA",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        );
      },
    },
    ...customFieldListColumns,
    {
      /**
       * F03 (doc 21) — o acionamento manual, na tela onde ele foi procurado.
       *
       * Sem CNPJ o enriquecimento não tem como identificar a empresa nas fontes, então o
       * botão não fica cinza e mudo: ele leva ao que destrava o resto. Um botão desabilitado
       * sem saída foi exatamente o que fez este item virar feedback.
       */
      id: "acaoEnriquecer",
      header: "Enriquecer",
      enableSorting: false,
      accessorFn: (row) => (row.taxId ? "1" : "0"),
      cell: ({ row }) => {
        const company = row.original;
        if (!company.taxId) {
          return (
            <ActionButton
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              onClick={(event) => {
                event.stopPropagation();
                navigate({ to: `/app/companies/${company.id}` });
              }}
            >
              Cadastrar CNPJ
            </ActionButton>
          );
        }
        const emCurso = enriquecendoId === company.id;
        return (
          <ActionButton
            variant="secondary"
            className="px-2.5 py-1 type-button-sm"
            disabled={enriquecendoId !== null || !podeEscrever}
            title={
              podeEscrever ? undefined : "Seu perfil de acesso não escreve em dados comerciais"
            }
            onClick={(event) => {
              event.stopPropagation();
              void enriquecerAgora(company);
            }}
          >
            {emCurso ? "Enriquecendo…" : "Enriquecer"}
          </ActionButton>
        );
      },
    },
    {
      /** D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */
      id: "acaoArquivar",
      header: "Arquivamento",
      enableSorting: false,
      accessorFn: (row) => (row.archivedAt ? "1" : "0"),
      cell: ({ row }) => {
        const company = row.original;
        if (company.archivedAt) {
          if (!isOrgAdmin) return <span className="text-text-muted">—</span>;
          return (
            <ActionButton
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              onClick={(event) => {
                event.stopPropagation();
                archiveAction.request(company.id, company.name, "unarchive");
              }}
            >
              Desarquivar
            </ActionButton>
          );
        }
        return (
          <ActionButton
            variant="ghost"
            className="px-2.5 py-1 type-button-sm"
            disabled={!podeEscrever}
            title={
              podeEscrever ? undefined : "Seu perfil de acesso não escreve em dados comerciais"
            }
            onClick={(event) => {
              event.stopPropagation();
              archiveAction.request(company.id, company.name, "archive");
            }}
          >
            Arquivar
          </ActionButton>
        );
      },
    },
  ];

  const contagem = companies.length;
  const rotuloDeContagem = contagem === 1 ? "registro" : "registros";

  usePageChrome({
    subtitle: loading
      ? "Carregando…"
      : erroDeCarregamento && contagem === 0
        ? undefined
        : `${formatCount(contagem)} ${rotuloDeContagem}`,
    actions: (
      <>
        <ImportCompaniesDialog onImported={refetch} />
        <CreateCompanyDialog onCreated={handleCreated} />
      </>
    ),
  });

  return (
    <div className={PAGE_FRAME}>
      {carteira === null ? null : (
        <div className={mostrarNoCelular ? undefined : "max-md:hidden"}>
          <SectionCard
            title="Completude da carteira"
            description="Quanto da base de empresas tem os campos que sustentam cobrança, enriquecimento e emissão."
            density="compacta"
          >
            <KpiRow columns={4}>
              <KpiCard
                label="Empresas"
                value={formatCount(carteira.total.value)}
                caption={
                  avisoDeEscopoProprio(shellUser, "as empresas")
                    ? "no seu acesso"
                    : "na organização"
                }
                delta={deltaDeContagem(carteira.total)}
                sparklinePoints={serieOuNada(carteira.total.sparkline)}
              />
              <KpiCard
                label="Com CNPJ"
                value={formatPercentFromPoints(carteira.withCnpj.percent)}
                scale={escala(carteira.withCnpj.value, carteira.withCnpj.total)}
                delta={deltaDeCompletude(carteira.withCnpj)}
                sparklinePoints={serieOuNada(carteira.withCnpj.sparkline)}
              />
              <KpiCard
                label="Com responsável"
                value={formatPercentFromPoints(carteira.withOwner.percent)}
                scale={escala(carteira.withOwner.value, carteira.withOwner.total)}
                delta={deltaDeCompletude(carteira.withOwner)}
                sparklinePoints={serieOuNada(carteira.withOwner.sparkline)}
              />
              <KpiCard
                label="Enriquecidas"
                value={formatPercentFromPoints(carteira.enriched.percent)}
                scale={escala(carteira.enriched.value, carteira.enriched.total)}
                delta={deltaDeCompletude(carteira.enriched)}
                sparklinePoints={serieOuNada(carteira.enriched.sparkline)}
              />
            </KpiRow>
            {/*
            A nota diz POR QUE não há variação — série ainda enchendo, ou perfil com recorte.
            Sem ela, um cartão sem a linha de variação e um cartão com variação zero pareceriam
            a mesma coisa, e a diferença entre "não mudou" e "ninguém mediu" é o assunto inteiro
            desta fase.
          */}
            {carteira.note ? (
              <p className="mt-3 font-sans type-aux text-text-muted">{carteira.note}</p>
            ) : null}
          </SectionCard>
        </div>
      )}

      <div className="barra-de-filtros flex flex-wrap items-center gap-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            aria-label="Buscar empresas"
            placeholder="Buscar empresa…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 pl-7 font-sans text-xs text-text focus:border-accent"
          />
        </div>
        {/* No celular os filtros e a completude ficam recolhidos: a lista começa na primeira tela. */}
        <ActionButton
          variant="secondary"
          className="px-2.5 py-1 type-button-sm md:hidden"
          aria-expanded={mostrarNoCelular}
          onClick={() => setMostrarNoCelular((aberto) => !aberto)}
        >
          {mostrarNoCelular ? "Ocultar filtros e completude" : "Filtros e completude"}
          {filtersActive ? " (filtro ativo)" : ""}
        </ActionButton>
        <div className={mostrarNoCelular ? "contents" : "contents max-md:hidden"}>
          <Select
            aria-label="Filtrar por segmento"
            value={segmentFilter}
            onValueChange={setSegmentFilter}
            options={[
              { value: ALL_FILTER, label: "Segmento: todos" },
              ...segmentOptions.map((segment) => ({ value: segment, label: segment })),
            ]}
            className="w-44"
          />
          <Select
            aria-label="Filtrar por responsável"
            value={ownerFilter}
            onValueChange={setOwnerFilter}
            options={[
              { value: ALL_FILTER, label: "Responsável: todos" },
              { value: SEM_RESPONSAVEL_FILTER, label: "Sem responsável" },
              ...ownerOptions.map((owner) => ({ value: owner.id, label: owner.name })),
            ]}
            className="w-44"
          />
          <Select
            aria-label="Filtrar por situação cadastral"
            value={registrationFilter}
            onValueChange={setRegistrationFilter}
            options={[
              { value: ALL_FILTER, label: "Situação: todas" },
              { value: "irregular", label: "Somente irregulares" },
            ]}
            className="w-44"
          />
          <Select
            aria-label="Filtrar por enriquecimento"
            value={enrichmentFilter}
            onValueChange={setEnrichmentFilter}
            options={[
              { value: ALL_FILTER, label: "Enriquecimento: todos" },
              { value: "enriquecida", label: "Já enriquecidas" },
              { value: "nao-enriquecida", label: "Nunca enriquecidas" },
            ]}
            className="w-48"
          />
          <Select
            aria-label="Filtrar por SOW"
            value={sowFilter}
            onValueChange={setSowFilter}
            options={[
              { value: ALL_FILTER, label: "SOW: todas" },
              { value: "sem_estimativa", label: "Sem estimativa" },
              { value: "faixa", label: "Faixa personalizada…" },
            ]}
            className="w-44"
          />
          {sowFilter === "faixa" ? (
            <>
              <InputNumero
                aria-label="SOW mínimo"
                placeholder="SOW mín. %"
                value={sowMinInput}
                onChange={(event) => setSowMinInput(event.target.value)}
                className="h-[34px] w-24 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              />
              <InputNumero
                aria-label="SOW máximo"
                placeholder="SOW máx. %"
                value={sowMaxInput}
                onChange={(event) => setSowMaxInput(event.target.value)}
                className="h-[34px] w-24 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              />
            </>
          ) : null}
          <Select
            aria-label="Filtrar por poder de compra"
            value={purchasingPowerFilter}
            onValueChange={setPurchasingPowerFilter}
            options={[
              { value: ALL_FILTER, label: "Poder de compra: todos" },
              { value: "sem_estimativa", label: "Sem estimativa" },
              { value: "alto", label: "Alto" },
              { value: "medio", label: "Médio" },
              { value: "baixo", label: "Baixo" },
            ]}
            className="w-52"
          />
          <Select
            aria-label="Ordenar lista"
            value={sortOption}
            onValueChange={setSortOption}
            options={[
              { value: ALL_FILTER, label: "Ordenar: padrão" },
              { value: "sow:asc", label: "SOW: menor → maior" },
              { value: "sow:desc", label: "SOW: maior → menor" },
              { value: "poder_compra:asc", label: "Poder de compra: menor → maior" },
              { value: "poder_compra:desc", label: "Poder de compra: maior → menor" },
            ]}
            className="w-56"
          />
          <Select
            aria-label="Filtrar por campo personalizado"
            value={customFieldFilterId}
            onValueChange={(value) => {
              setCustomFieldFilterId(value);
              setCustomFieldFilterValue("");
            }}
            options={[
              { value: NENHUM_CAMPO_PERSONALIZADO, label: "Campo personalizado: nenhum" },
              ...(customFieldDefinitions ?? [])
                .filter((definition) => definition.showInFilter)
                .sort((a, b) => a.sortOrder - b.sortOrder)
                .map((definition) => ({ value: definition.id, label: definition.label })),
            ]}
            className="w-52"
          />
          {customFieldFilterId !== NENHUM_CAMPO_PERSONALIZADO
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
            id="mostrar-arquivados-empresas"
          />
        </div>
        {filtersActive ? (
          <ActionButton
            variant="secondary"
            className="px-2.5 py-1 type-button-sm"
            onClick={clearFilters}
          >
            Limpar filtros
          </ActionButton>
        ) : null}
      </div>

      {selectedCompanies.length > 0 ? (
        <SectionCard density="compacta" bodyClassName="flex flex-wrap items-center gap-3">
          <span className="font-sans type-aux text-text">
            {selectedCompanies.length}{" "}
            {selectedCompanies.length === 1 ? "empresa selecionada" : "empresas selecionadas"}
          </span>
          <Select
            aria-label="Atribuir responsável às empresas selecionadas"
            value={bulkOwnerId}
            onValueChange={setBulkOwnerId}
            options={[
              { value: "", label: "Escolher responsável…" },
              ...orgUsers.map((user) => ({ value: user.id, label: user.name })),
            ]}
            className="w-48"
          />
          <ActionButton
            variant="secondary"
            className="px-2.5 py-1 type-button-sm"
            onClick={handleBulkAssignOwner}
            disabled={assigning || !bulkOwnerId}
          >
            {assigning ? "Atribuindo…" : "Atribuir responsável"}
          </ActionButton>
          {bulkError ? <InlineError message={bulkError} className="type-aux" /> : null}
        </SectionCard>
      ) : null}

      {/* F03 (doc 21): enriquecimento acionado da lista falha visível, não em silêncio. */}
      {erroDeEnriquecimento ? (
        <InlineError message={erroDeEnriquecimento} variant="banner" />
      ) : null}

      {loading ? (
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" onRetry={recarregar} />
      ) : companies.length === 0 &&
        !searchQuery.trim() &&
        avisoDeEscopoProprio(shellUser, "as empresas") ? (
        <EmptyState
          title="Nenhuma empresa sua"
          description={avisoDeEscopoProprio(shellUser, "as empresas")!}
          action={null}
        />
      ) : companies.length === 0 && !searchQuery.trim() ? (
        <EmptyState
          title="Nenhuma empresa cadastrada ainda"
          description="Crie a primeira empresa ou importe sua carteira atual por CSV."
          action={
            <>
              <CreateCompanyDialog
                onCreated={handleCreated}
                triggerLabel="Cadastrar primeira empresa"
              />
              <ImportCompaniesDialog onImported={refetch} />
            </>
          }
        />
      ) : companies.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
          action={<ActionButton onClick={() => setSearchQuery("")}>Limpar busca</ActionButton>}
        />
      ) : filteredCompanies.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste os filtros ou limpe-os para ver todos os registros."
          action={<ActionButton onClick={clearFilters}>Limpar filtros</ActionButton>}
        />
      ) : (
        <CompanyTable
          columns={columns}
          rows={filteredCompanies}
          onRowClick={(row) => navigate({ to: `/app/companies/${row.id}` })}
          selectable
          onSelectionChange={setSelectedCompanies}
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
