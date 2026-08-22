import { Bar, CartesianGrid, BarChart as RechartsBarChart, XAxis, YAxis } from "recharts";
import { cx } from "../../utils/cx";
import { corDaSerie } from "../../foundations/seriesColors";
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
 * paleta `--chart-1..6` e a formatação padrão do CMCRM. A ORDEM em que as séries consomem essa
 * paleta é `SERIES_COLOR_ORDER` (`foundations/seriesColors.ts`, doc 21 Fase 1) — compartilhada
 * com `LineChart`, e o motivo de ela não ser mais `1,2,3…` está escrito lá. Diferente do funil/pizza (adaptados de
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
/**
 * Largura do eixo Y, em pixels, para caber o maior rótulo que ele vai desenhar.
 *
 * doc 19 Fase 6 (pendência do §5.5.6): era `width={56}` fixo. Com `tickMargin={8}` isso deixa
 * 48px de texto, e "1.000.000" mede 54 — o rótulo transbordava 11px à esquerda e o SVG o
 * cortava, mostrando "000.000". Aumentar o número fixo consertaria este gráfico e encolheria
 * todos os outros, inclusive os que mostram "12" ou "45%".
 *
 * O maior TICK não é o maior dado: o Recharts arredonda o domínio para cima, e nesse
 * arredondamento o rótulo pode ganhar um dígito (999.000 vira um eixo que termina em
 * 1.000.000, de 7 para 9 caracteres). Por isso a conta mede também o valor 25% acima do
 * máximo — é uma folga barata que evita justamente o caso que produziu o defeito.
 *
 * `6.6px` por caractere é a largura média de um dígito em `font-mono` a 12px, a fonte que o
 * `ChartContainer` aplica aos rótulos de eixo. `56` continua sendo o piso: nenhum gráfico
 * fica mais apertado do que já era.
 */
function larguraDoEixoY(
  data: BarChartDatum[],
  series: BarChartSeries[],
  formatValue: (value: number) => string,
): number {
  const valores = data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0)));
  const maior = valores.length > 0 ? Math.max(...valores) : 0;
  if (!Number.isFinite(maior)) return 56;
  const caracteres = Math.max(formatValue(maior).length, formatValue(maior * 1.25).length);
  return Math.max(56, Math.ceil(caracteres * 6.6) + 12);
}

/** F02 (doc 21) — quanto de largura cada categoria merece antes do gráfico virar faixa vazia. */
const LARGURA_POR_CATEGORIA_REM = 15;
const LARGURA_DO_EIXO_REM = 6;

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
    /*
     * `max-h` (F02, doc 21): a proporção 2/1 amarra a ALTURA à largura disponível, sem teto —
     * medido na instância real, "Previsão de fechamento por mês" desenhava 982x491 a 1280px de
     * viewport e 1622x811 a 1920px, mais alto que a janela inteira. Quanto maior o monitor,
     * mais desproporcional ficava; com uma categoria só (o caso do tenant real, uma única
     * oportunidade com data de fechamento) virava uma faixa de cor de 800px de altura.
     *
     * O teto não substitui a proporção: em telas estreitas o 2/1 continua mandando (390px de
     * largura -> 195px de altura), e o piso evita o gráfico espremido a ponto de o eixo não
     * caber. Mesma linha e mesmo motivo em `LineChart`.
     */
    <ChartContainer
      config={config}
      className={cx("aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full", className)}
      /*
       * Largura pelo conteúdo (F02, doc 21, segunda metade do mesmo relato): com o teto de
       * altura resolvido, duas barras finas ainda ficavam boiando numa faixa de 1600px, que é a
       * mesma desproporção deitada. O gráfico não passa da largura que as categorias pedem —
       * ~15rem cada, mais o eixo — e para de esticar quando há pouco dado. Com muitas
       * categorias o limite fica acima da largura do card e some sozinho.
       */
      style={{ maxWidth: `${LARGURA_POR_CATEGORIA_REM * data.length + LARGURA_DO_EIXO_REM}rem` }}
    >
      <RechartsBarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="category" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={(value: number) => formatValue(value)}
          width={larguraDoEixoY(data, series, formatValue)}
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
            fill={s.color ?? corDaSerie(index)}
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
    const chartSeries: BarChartSeries[] = [{ key: "value", label: "Valor", color: corDaSerie(0) }];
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
      color: corDaSerie(index),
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
