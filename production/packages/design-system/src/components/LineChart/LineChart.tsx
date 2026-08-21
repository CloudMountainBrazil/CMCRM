import { CartesianGrid, Line, LineChart as RechartsLineChart, XAxis, YAxis } from "recharts";
import { cx } from "../../utils/cx";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "../ChartContainer/ChartContainer";
import type { MetricSeries } from "../BarChart/BarChart";

/*
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3, Parte A) — mesmo padrão
 * trocável de `BarChart.tsx` (ver comentário lá): primitivo genérico sobre `recharts`+
 * `ChartContainer` (Fase 8) + wrapper de domínio. Linha é inerentemente série ao longo de um
 * eixo ordenado (tempo/trimestre/mês) — usada pelo motor manual (`win_rate_trend`, único
 * metric desta fase que exige período) e pela Análise de IA (Parte B, ex. "win rate deste ano
 * vs. ano anterior por trimestre" — duas séries no mesmo eixo de trimestre).
 */

export interface LineChartSeries {
  key: string;
  label: string;
  color?: string;
}

export interface LineChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

export interface LineChartProps {
  data: LineChartDatum[];
  series: LineChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  animate?: boolean;
}

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

/** Primitivo genérico — uma ou mais séries plotadas sobre o mesmo eixo categórico (mês/trimestre/ano). */
export function LineChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  animate = true,
}: LineChartProps) {
  if (data.length === 0 || series.length === 0) return null;

  const config: ChartConfig = Object.fromEntries(
    series.map((s) => [s.key, { label: s.label, color: s.color }]),
  );

  return (
    /* Mesmo teto de altura do `BarChart` e pelo mesmo motivo (F02, doc 21). */
    <ChartContainer
      config={config}
      className={cx("aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full", className)}
    >
      <RechartsLineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="category" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={(value: number) => formatValue(value)}
          width={56}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(value) => (
                <span className="font-mono font-medium text-text tabular-nums">
                  {formatValue(Number(value))}
                </span>
              )}
            />
          }
        />
        {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
        {series.map((s, index) => (
          <Line
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stroke={s.color ?? `var(--chart-${(index % 6) + 1})`}
            strokeWidth={2}
            dot={{ r: 3 }}
            isAnimationActive={animate}
          />
        ))}
      </RechartsLineChart>
    </ChartContainer>
  );
}

LineChart.displayName = "LineChart";

export interface MetricLineChartProps {
  series: MetricSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  animate?: boolean;
}

const METRIC_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

/** Wrapper de domínio — mesma forma de dado (`series: {key,label,points:{x,y}[]}[]`) já devolvida por `ReportDataDto`/blocos da Análise de IA, sem transformação extra na tela. */
export function MetricLineChart({ series, formatValue, className, animate }: MetricLineChartProps) {
  if (!series || series.length === 0) return null;
  const categories = series[0]!.points.map((p) => p.x);
  const data: LineChartDatum[] = categories.map((category, index) => {
    const datum: LineChartDatum = { category };
    for (const s of series) datum[s.key] = s.points[index]?.y ?? 0;
    return datum;
  });
  const chartSeries: LineChartSeries[] = series.map((s, index) => ({
    key: s.key,
    label: s.label,
    color: METRIC_COLORS[index % METRIC_COLORS.length],
  }));
  return (
    <LineChart
      data={data}
      series={chartSeries}
      formatValue={formatValue}
      className={className}
      animate={animate}
    />
  );
}

MetricLineChart.displayName = "MetricLineChart";
