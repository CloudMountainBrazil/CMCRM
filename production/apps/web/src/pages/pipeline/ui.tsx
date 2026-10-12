import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Select as RadixSelect } from "radix-ui";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  Bar,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  BarChart as RechartsBarChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em OpportunitiesPage.tsx (Fase 2-B) e
 * em pages/products/ui.tsx (Fase 3). Aqui entram os blocos que so o Pipeline usa (faixa de
 * KPI, cartao de secao, estado vazio e o grafico de barras): porta direta de
 * BarChart.tsx/ChartContainer.tsx/KpiRow.tsx/SectionCard.tsx/EmptyState.tsx/Skeleton.tsx do
 * pacote, com so o que esta pagina consome — sem `animate`, sem `MetricBarChart`, sem icone no
 * tooltip/legenda.
 */

/** Moldura padrao de uma pagina inteira — mesmo valor do `PAGE_FRAME` aposentado. */
export const PAGE_FRAME = "flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8";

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

/** Selo — mesma anatomia (ponto + rotulo) do `Badge` do pacote compartilhado, sem o import. */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/** Botao primario — mesma anatomia ja usada em CreateProductDialog.tsx/OpportunitiesPage.tsx. */
export function Button({
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45 ${className ?? ""}`}
      {...props}
    />
  );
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
        className={`flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent ${className ?? ""}`}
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
 * Cartao de bloco — porta de `SectionCard.tsx`. So o Pipeline usa densidade `confortavel`
 * (o padrao do componente original), por isso a prop nao e reexposta aqui.
 */
export function SectionCard({
  title,
  description,
  actions,
  children,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const hasHead = Boolean(title || description || actions);
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-3.5">
          <div className="min-w-0">
            {title ? <h2 className="type-card-title text-text">{title}</h2> : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/** Estado vazio — porta de `EmptyState.tsx`. */
export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
export function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

/** Serie curta do indicador — porta de `Sparkline.tsx`, so o traco (sem StatTile/MeterTile). */
function Sparkline({ points }: { points: number[] }) {
  if (points.length === 0) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Serie constante nao tem variacao para desenhar — sem esta guarda o fallback nivelaria
  // todo ponto na mesma altura, uma linha reta que o olho le como "cartao cheio" sem motivo.
  if (max === min) return null;
  const range = max - min;
  const stepX = 64 / (points.length - 1 || 1);
  const coords = points.map((value, index) => {
    const x = index * stepX;
    const y = 20 - ((value - min) / range) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const headCoords = coords.slice(-3).join(" ");
  const lastCoord = coords.at(-1)!;
  return (
    <svg
      className="mt-0.5 h-[22px] w-full"
      viewBox="0 0 64 22"
      preserveAspectRatio="none"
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
  );
}

/** Faixa de KPI com anatomia unica — porta de `KpiRow.tsx`/`KpiCard.tsx`. */
export function KpiCard({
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
      <span className="type-eyebrow text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="type-kpi text-text">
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

export function KpiRow({ columns = 4, children }: { columns?: 2 | 3 | 4; children: ReactNode }) {
  const columnClasses: Record<2 | 3 | 4, string> = {
    2: "grid-cols-2",
    3: "grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
  };
  return <div className={`grid gap-2.5 ${columnClasses[columns]}`}>{children}</div>;
}

/**
 * Ordem de consumo da paleta de series (`--chart-1..6`) — mesma ordem de
 * `foundations/seriesColors.ts`, que existe para o par azul/roxo so se encontrar na 4a serie
 * (contraste insuficiente sob deuteranopia). O Pipeline usa no maximo 2 series por grafico,
 * mas a ordem fica inteira para nao reintroduzir o defeito se um grafico futuro crescer.
 */
const SERIES_COLOR_ORDER = [
  "var(--chart-1)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-2)",
  "var(--chart-6)",
  "var(--chart-3)",
];

function corDaSerie(index: number): string {
  return SERIES_COLOR_ORDER[index % SERIES_COLOR_ORDER.length]!;
}

export interface BarChartSeries {
  key: string;
  label: string;
}

export interface BarChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

interface TooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
}

function BarraTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  formatValue: (value: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="grid min-w-[8rem] gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
      {label !== undefined ? <div className="font-medium text-text">{label}</div> : null}
      <div className="grid gap-1.5">
        {payload.map((item, index) => (
          <div key={index} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
              style={{ backgroundColor: item.color }}
            />
            <span className="flex-1 text-text-muted">{item.name}</span>
            <span className="font-mono font-medium text-text tabular-nums">
              {formatValue(Number(item.value ?? 0))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BarraLegenda({ payload }: { payload?: { value?: string; color?: string }[] }) {
  if (!payload || payload.length === 0) return null;
  return (
    <div className="flex items-center justify-center gap-4 pt-3 font-sans type-aux text-text-muted">
      {payload.map((item, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: item.color }}
          />
          {item.value}
        </div>
      ))}
    </div>
  );
}

/**
 * Legenda no TOPO do cartao, junto do titulo (pedido do dono, 12/10, 3a rodada: a legenda
 * ficava solta embaixo do grafico, sem relacao visual com ele). Mesmo marcador/cor de
 * `BarraLegenda` — so muda onde mora: aqui vai em `actions` do `SectionCard`, nao depois
 * das barras. Quem usa passa a MESMA lista de `series` do `BarChart` e chama `legend={false}`
 * no grafico, para nao duplicar a legenda embaixo.
 */
export function BarChartLegend({ series }: { series: BarChartSeries[] }) {
  return (
    <div className="flex items-center gap-3 font-sans type-aux text-text-muted">
      {series.map((s, index) => (
        <div key={s.key} className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: corDaSerie(index) }}
          />
          {s.label}
        </div>
      ))}
    </div>
  );
}

/**
 * Largura do eixo Y para caber o maior rotulo numerico — porta de `larguraDoEixoY`.
 *
 * O eixo nao mostra so o valor no topo da escala: o Recharts arredonda o teto e distribui
 * ticks intermediarios, e um tick do MEIO pode ficar mais largo que o do topo ("R$ 700mil" tem
 * 9 caracteres, "R$ 1,4M" tem 7 — "mil" e mais longo que "M"). Por isso medimos o rotulo em
 * varios pontos da escala (quartos do maior valor), nao so no extremo — achado do dono, 12/10:
 * "R$ 700mil"/"R$ 350mil" apareciam cortados a esquerda.
 */
function larguraDoEixoY(
  data: BarChartDatum[],
  series: BarChartSeries[],
  formatValue: (value: number) => string,
): number {
  const valores = data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0)));
  const maior = valores.length > 0 ? Math.max(...valores) : 0;
  if (!Number.isFinite(maior) || maior <= 0) return 56;
  const caracteres = [0.25, 0.5, 0.75, 1, 1.25]
    .map((fracao) => formatValue(maior * fracao).length)
    .reduce((max, len) => Math.max(max, len), 0);
  return Math.max(56, Math.ceil(caracteres * 6.2) + 10);
}

/** Largura do eixo de categoria quando deitado — porta de `larguraDoEixoDeCategoria`. Mesma
 * conta de `larguraDoEixoY`: cabe o maior rotulo (nome de etapa) em uma linha so. */
function larguraDoEixoDeCategoria(data: BarChartDatum[]): number {
  const maior = data.reduce((max, d) => Math.max(max, String(d.category).length), 0);
  return Math.min(176, Math.max(56, Math.ceil(maior * 6.2) + 10));
}

const ALTURA_POR_CATEGORIA_PX = 34;
const ALTURA_DE_MOLDURA_PX = 56;

export interface BarChartProps {
  data: BarChartDatum[];
  series: BarChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  orientation?: "colunas" | "barras";
  colorOf?: (datum: BarChartDatum) => string;
  threshold?: { value: number; label: string };
  /** Falso quando o cartao ja mostra a legenda no topo (`BarChartLegend`) — evita duplicar embaixo. */
  legend?: boolean;
}

/**
 * Grafico de barras — porta direta de `BarChart.tsx` do pacote (`recharts` +
 * `ResponsiveContainer`, sem o `ChartContainer` generico: aqui so havia um unico consumidor,
 * nao precisa do contexto de config por `data-chart`). Mesmas regras: `colorOf` so vale com
 * uma serie (cor e estado, nao identidade de serie com mais de uma), `threshold` desenha
 * DEPOIS das barras para nao ficar atras da que ultrapassa o limite.
 */
export function BarChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  orientation = "colunas",
  colorOf,
  threshold,
  legend = true,
}: BarChartProps) {
  if (data.length === 0 || series.length === 0) return null;

  const deitado = orientation === "barras";
  const corPorPonto = deitado || series.length === 1 ? colorOf : undefined;

  const barras = series.map((s, index) => (
    <Bar
      key={s.key}
      dataKey={s.key}
      name={s.label}
      fill={corDaSerie(index)}
      radius={deitado ? [0, 4, 4, 0] : [4, 4, 0, 0]}
      maxBarSize={deitado ? 24 : 48}
    >
      {corPorPonto
        ? data.map((datum) => <Cell key={String(datum.category)} fill={corPorPonto(datum)} />)
        : null}
    </Bar>
  ));

  const ancoraDoLimite = deitado ? { x: threshold?.value } : { y: threshold?.value };
  const posicaoDoRotulo = deitado ? ("top" as const) : ("right" as const);
  const linhaDeLimite = threshold ? (
    <ReferenceLine
      {...ancoraDoLimite}
      stroke="var(--chart-line-primary)"
      strokeDasharray="4 4"
      strokeWidth={1.5}
      label={{
        value: threshold.label,
        position: posicaoDoRotulo,
        fill: "var(--text-muted)",
        fontSize: 10,
      }}
    />
  ) : null;

  const moldura = "[&_.recharts-cartesian-axis-tick_text]:fill-text-muted";

  if (deitado) {
    return (
      <div
        className={`w-full ${moldura} ${className ?? ""}`}
        style={{ height: `${data.length * ALTURA_POR_CATEGORIA_PX + ALTURA_DE_MOLDURA_PX}px` }}
      >
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart
            data={data}
            layout="vertical"
            margin={{ top: 16, right: 16, left: 0, bottom: 0 }}
          >
            <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
            <XAxis
              type="number"
              tick={{ fontSize: 9 }}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              tickFormatter={(value: number) => formatValue(value)}
            />
            <YAxis
              type="category"
              dataKey="category"
              tick={{ fontSize: 9 }}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              width={larguraDoEixoDeCategoria(data)}
            />
            <Tooltip content={<BarraTooltip formatValue={formatValue} />} />
            {series.length > 1 && legend ? <Legend content={<BarraLegenda />} /> : null}
            {barras}
            {linhaDeLimite}
          </RechartsBarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className={`h-56 w-full ${moldura} ${className ?? ""}`}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsBarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="category"
            tick={{ fontSize: 9 }}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
          />
          <YAxis
            tick={{ fontSize: 9 }}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) => formatValue(value)}
            width={larguraDoEixoY(data, series, formatValue)}
          />
          <Tooltip content={<BarraTooltip formatValue={formatValue} />} />
          {series.length > 1 && legend ? <Legend content={<BarraLegenda />} /> : null}
          {barras}
          {linhaDeLimite}
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Tabela com ordenacao e paginacao — porta de `DataTable.tsx` do pacote, mesma tecnica ja
 * usada por `ProductTable` em `pages/products/ProductsPage.tsx` (Fase 3) e por
 * `OpportunityTable` em `OpportunitiesPage.tsx` (Fase 2-B): sem `selectable`/`onRowClick`,
 * que esta pagina nunca usou.
 */
export function DataTable<TData>({
  columns,
  data,
  getRowId,
  caption,
}: {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  caption?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    getRowId,
    onSortingChange: setSorting,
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
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full border-collapse font-sans text-xs">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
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
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-6 text-center text-text-muted">
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-mist">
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
              Proxima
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
