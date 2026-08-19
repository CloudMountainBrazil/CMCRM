import { Bar, CartesianGrid, BarChart as RechartsBarChart, XAxis, YAxis } from "recharts";
import { cx } from "../../utils/cx";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "../ChartContainer/ChartContainer";

/*
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3, Parte A — motor de relatórios
 * manual) — `BarChart`/`LineChart` seguem o MESMO padrão trocável já usado por `FunnelChart`/
 * `PipelineFunnelChart` e `PieChart`/`DistributionPieChart` (Fases 8-10): um primitivo
 * genérico sobre `recharts`+`ChartContainer` (Fase 8) e um wrapper de domínio que aplica a
 * paleta `--chart-1..6` e a formatação padrão do CMCRM. Diferente do funil/pizza (adaptados de
 * um componente 21st.dev específico), não havia um componente de terceiro escolhido para
 * barra nesta fase (`glowing-bar-chart`/`animated-card-chart` seguem só "candidato", seção 2
 * deste doc) — construído direto sobre o `RechartsPrimitive.BarChart` padrão via
 * `ChartContainer`, mesma base já usada pela pizza.
 */

export interface BarChartSeries {
  key: string;
  label: string;
  color?: string;
}

export interface BarChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

export interface BarChartProps {
  data: BarChartDatum[];
  series: BarChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  /** Desligado nos testes deste componente — mesmo achado real já documentado em `PieChart.tsx` (jsdom não roda a animação de montagem do recharts). */
  animate?: boolean;
}

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

/**
 * Primitivo genérico — reaproveitável em qualquer tela que precise de barras categóricas (uma ou
 * mais séries agrupadas).
 *
 * `maxBarSize` (doc 14 Fase 5, achado da crítica visual): sem teto, o recharts divide a largura
 * disponível entre as categorias, e uma previsão com UM mês desenhava duas barras de ~400px de
 * largura ocupando a tela — o gráfico deixava de comunicar proporção e virava um bloco de cor.
 * O teto só tem efeito quando há poucas categorias, que é exatamente quando o problema aparece.
 */
export function BarChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  animate = true,
}: BarChartProps) {
  if (data.length === 0 || series.length === 0) return null;

  const config: ChartConfig = Object.fromEntries(
    series.map((s) => [s.key, { label: s.label, color: s.color }]),
  );

  return (
    <ChartContainer config={config} className={cx("aspect-[2/1] w-full", className)}>
      <RechartsBarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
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
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            fill={s.color ?? `var(--chart-${(index % 6) + 1})`}
            radius={[4, 4, 0, 0]}
            isAnimationActive={animate}
            maxBarSize={72}
          />
        ))}
      </RechartsBarChart>
    </ChartContainer>
  );
}

BarChart.displayName = "BarChart";

export interface MetricSlice {
  key: string;
  label: string;
  value: number;
}

export interface MetricSeries {
  key: string;
  label: string;
  points: { x: string; y: number }[];
}

export interface MetricBarChartProps {
  /** Atalho de série única — uma barra por item (ex. win rate por vendedor). */
  slices?: MetricSlice[];
  /** Múltiplas séries agrupadas por categoria (ex. reuniões/tarefas/comunicações por vendedor). */
  series?: MetricSeries[];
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

/**
 * Wrapper de domínio — mesmo espírito de `DistributionPieChart`/`PipelineFunnelChart`: a tela
 * nunca importa `BarChart` (primitivo genérico) diretamente, importa este componente
 * reaproveitável tanto pelo motor de relatórios manual (Fase 19 Parte A) quanto pelos blocos
 * de gráfico da Análise de IA (Fase 19 Parte B) — mesma forma de dado (`slices`/`series`) que
 * `ReportDataDto`/os blocos do agente de IA já devolvem, sem transformação extra na tela.
 */
export function MetricBarChart({
  slices,
  series,
  formatValue,
  className,
  animate,
}: MetricBarChartProps) {
  if (slices && slices.length > 0) {
    const data: BarChartDatum[] = slices.map((s) => ({ category: s.label, value: s.value }));
    const chartSeries: BarChartSeries[] = [
      { key: "value", label: "Valor", color: METRIC_COLORS[0] },
    ];
    return (
      <BarChart
        data={data}
        series={chartSeries}
        formatValue={formatValue}
        className={className}
        animate={animate}
      />
    );
  }
  if (series && series.length > 0) {
    const categories = series[0]!.points.map((p) => p.x);
    const data: BarChartDatum[] = categories.map((category, index) => {
      const datum: BarChartDatum = { category };
      for (const s of series) datum[s.key] = s.points[index]?.y ?? 0;
      return datum;
    });
    const chartSeries: BarChartSeries[] = series.map((s, index) => ({
      key: s.key,
      label: s.label,
      color: METRIC_COLORS[index % METRIC_COLORS.length],
    }));
    return (
      <BarChart
        data={data}
        series={chartSeries}
        formatValue={formatValue}
        className={className}
        animate={animate}
      />
    );
  }
  return null;
}

MetricBarChart.displayName = "MetricBarChart";
