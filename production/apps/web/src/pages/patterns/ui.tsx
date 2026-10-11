import type { ButtonHTMLAttributes, ReactNode } from "react";
import {
  Cell,
  LabelList,
  Pie,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em pages/admin/ui.tsx, pages/reports/
 * ui.tsx e pages/pipeline/ui.tsx. Aqui entram so os blocos que o catalogo demonstra: botao,
 * cabecalho de pagina, cartao de secao, estado vazio, faixa de KPI e o grafico de pizza —
 * porta direta de Button.tsx/PageHeader.tsx/SectionCard.tsx/EmptyState.tsx/KpiRow.tsx/
 * KpiCard.tsx/PieChart.tsx do pacote, sem o `ChartContainer` generico (aqui so ha um
 * consumidor do grafico, nao precisa do contexto de config por `data-chart`).
 */

export type ButtonVariant = "primary" | "secondary" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botao local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

export interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Cabecalho de pagina local — mesma anatomia do `PageHeader` do pacote compartilhado, sem o
 * import; renderiza `h2` (ordem do dono, 29/09/2026: o `h1` da rota vive na Topbar). */
export function PageHeader({ title, subtitle, eyebrow, actions, className = "" }: PageHeaderProps) {
  return (
    <header className={`flex flex-wrap items-start justify-between gap-4 ${className}`}>
      <div className="min-w-0">
        {eyebrow ? (
          <div className="font-sans text-[11px] font-medium tracking-wide text-text-muted uppercase">
            {eyebrow}
          </div>
        ) : null}
        <h2 className="text-xl font-semibold text-text">{title}</h2>
        {subtitle ? (
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export type SectionCardDensity = "confortavel" | "compacta";
export type SectionHeadingLevel = 2 | 3 | 4;

export interface SectionCardProps {
  title?: string;
  description?: string;
  density?: SectionCardDensity;
  headingLevel?: SectionHeadingLevel;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/** Cartao local — mesma anatomia do `SectionCard` do pacote compartilhado, sem o import. */
export function SectionCard({
  title,
  description,
  density = "confortavel",
  headingLevel = 2,
  actions,
  footer,
  children,
  className = "",
  bodyClassName = "",
}: SectionCardProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const padding = density === "compacta" ? "px-3 py-2.5" : "px-4 py-3.5";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className}`}
    >
      {hasHead ? (
        <div className={`flex flex-wrap items-start justify-between gap-3 ${padding} pb-0`}>
          <div className="min-w-0">
            {title ? (
              <Heading className="font-sans text-[13px] font-semibold text-text">{title}</Heading>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans text-[12px] text-text-soft">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`${padding} ${hasHead ? "pt-2.5" : ""} ${bodyClassName}`}>{children}</div>
      {footer ? <div className="border-t border-border px-4 py-2.5">{footer}</div> : null}
    </section>
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/** Bloco local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
export function EmptyState({ title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7 ${className}`}
    >
      <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-[13px] text-text-soft">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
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
      <span className="font-sans text-[10.5px] font-medium text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-sans text-lg font-semibold text-text tabular-nums">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-[11px] font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span
            className={`font-sans text-[10.5px] font-semibold ${deltaTrendClasses[delta.trend]}`}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {caption ? <span className="font-sans text-[10px] text-text-muted">{caption}</span> : null}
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
 * `foundations/seriesColors.ts` do pacote.
 */
const CHART_COLOR_CYCLE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

function defaultFormatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

export interface DistributionSlice {
  key: string;
  label: string;
  value: number;
}

/**
 * Pizza "pinwheel" — porta direta de `PieChart.tsx`/`DistributionPieChart` do pacote. Cada
 * fatia e um `<Pie>` independente com raio interno fixo e raio externo crescente por posicao
 * na ordem ascendente de valor (mecanica real do componente original, nao e uma pizza comum).
 * Legenda propria em divs (nao a auto-deteccao do `Legend` do recharts): com N `<Pie>` de 1
 * fatia cada, a heuristica nativa nao resolve os rotulos corretamente — mesmo achado ja
 * registrado no pacote.
 */
export function DistributionPieChart({
  slices,
  formatValue = defaultFormatBRL,
  className,
}: {
  slices: DistributionSlice[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const total = slices.reduce((sum, d) => sum + d.value, 0);
  if (slices.length === 0 || total <= 0) return null;

  const data = slices.map((slice, index) => ({
    ...slice,
    color: CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!,
  }));

  // Ordem ascendente por valor (a menor fatia primeiro): e essa ordem que dirige o raio
  // externo crescente. `slice()` antes de `sort()` para nao mutar o array recebido via prop.
  const ordenadas = data.slice().sort((a, b) => a.value - b.value);
  const innerRadius = 30;
  const baseRadius = 50;
  const sizeIncrement = 10;

  // Soma de prefixo pura (sem acumulador mutavel durante o render): cada fatia comeca onde a
  // anterior terminou, e o proprio array acumula o resultado em vez de uma variavel reatribuida.
  const arcos = ordenadas.reduce<
    Array<{
      slice: (typeof ordenadas)[number];
      index: number;
      startAngle: number;
      endAngle: number;
    }>
  >((acc, slice, index) => {
    const startAngle = index === 0 ? 0 : acc[index - 1]!.endAngle;
    const endAngle = startAngle + (slice.value / total) * 360;
    return [...acc, { slice, index, startAngle, endAngle }];
  }, []);

  return (
    <div className={`flex flex-col items-center gap-2 ${className ?? ""}`}>
      {/* `w-full` e essencial: sem ele, o wrapper `items-center` encolhe o filho flex para
         largura de conteudo e o `aspect-square` calcula altura sobre largura 0 — o grafico
         nunca aparece, so a legenda embaixo (achado real do pacote, mesmo motivo aqui). */}
      <div className="mx-auto aspect-square max-h-[260px] w-full max-w-[260px] [&_.recharts-text]:fill-surface">
        <ResponsiveContainer width="100%" height="100%">
          <RechartsPieChart>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const slice = payload[0]?.payload as DistributionSlice | undefined;
                return (
                  <div className="flex min-w-[8rem] items-center justify-between gap-3 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans text-xs shadow-sm">
                    <span className="text-text-muted">{slice?.label}</span>
                    <span className="font-mono font-medium text-text tabular-nums">
                      {formatValue(Number(slice?.value ?? 0))}
                    </span>
                  </div>
                );
              }}
            />
            {arcos.map(({ slice, index, startAngle, endAngle }) => (
              <Pie
                key={slice.key}
                data={[slice]}
                nameKey="label"
                dataKey="value"
                innerRadius={innerRadius}
                outerRadius={baseRadius + index * sizeIncrement}
                cornerRadius={4}
                startAngle={startAngle}
                endAngle={endAngle}
              >
                <Cell fill={slice.color} />
                <LabelList
                  dataKey="value"
                  stroke="none"
                  fontSize={11}
                  fontWeight={500}
                  fill="currentColor"
                  formatter={() => `${Math.round((slice.value / total) * 100)}%`}
                />
              </Pie>
            ))}
          </RechartsPieChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {data.map((d) => (
          <span
            key={d.key}
            className="flex items-center gap-1.5 font-sans text-[11px] text-text-muted"
          >
            <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: d.color }} />
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
