import {
  Bar,
  CartesianGrid,
  Cell,
  ReferenceLine,
  BarChart as RechartsBarChart,
  XAxis,
  YAxis,
} from "recharts";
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
  /**
   * `"colunas"` (padrão) = barra em pé, categoria no eixo X — o formato de todos os gráficos de
   * barra que existiam antes do doc 21 Fase 3, e o caminho que fica byte-idêntico quando esta
   * prop é omitida. `"barras"` = barra deitada, categoria no eixo Y: é o formato certo quando o
   * rótulo da categoria é um nome (etapa do pipeline, vendedor) em vez de um período — nome
   * deitado cabe, nome em pé vira texto na diagonal ou reticências.
   */
  orientation?: "colunas" | "barras";
  /**
   * Cor POR PONTO, quando a cor comunica estado e não série.
   *
   * `SERIES_COLOR_ORDER` responde "qual série é esta?" e distribui matizes por posição. Há
   * gráfico em que a pergunta é outra — "esta barra está dentro ou fora do limite?" — e aí a
   * cor tem significado semântico fixo. Deixar a rotação categórica decidir faria uma barra
   * sair vermelha por acaso de índice e contradizer o selo de risco ao lado dela na mesma tela.
   * Só é consultada quando há UMA série; com várias, a cor volta a ser identidade de série.
   */
  colorOf?: (datum: BarChartDatum) => string;
  /** Limite desenhado como linha de referência sobre o eixo dos valores. */
  threshold?: { value: number; label: string };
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

/**
 * Largura do eixo de CATEGORIA quando o gráfico é deitado (doc 21 Fase 3).
 *
 * Deitado, o eixo Y deixa de mostrar números e passa a mostrar nomes — "Proposta enviada" mede
 * bem mais que "1.000.000". Reusar `larguraDoEixoY` aqui cortaria o nome da etapa, que é
 * exatamente o motivo de a barra ser deitada. `6.2px` por caractere é a largura média de letra
 * em `font-sans` a 11px (a fonte dos rótulos de eixo do `ChartContainer`); o teto de 11rem
 * impede que uma etapa de nome comprido coma a área do gráfico.
 */
function larguraDoEixoDeCategoria(data: BarChartDatum[]): number {
  const maior = data.reduce((max, d) => Math.max(max, String(d.category).length), 0);
  return Math.min(176, Math.max(72, Math.ceil(maior * 6.2) + 12));
}

/** Altura por categoria no formato deitado — o equivalente de `LARGURA_POR_CATEGORIA_REM`. */
const ALTURA_POR_CATEGORIA_PX = 34;
const ALTURA_DE_MOLDURA_PX = 56;

export function BarChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  animate = true,
  orientation = "colunas",
  colorOf,
  threshold,
}: BarChartProps) {
  if (data.length === 0 || series.length === 0) return null;

  const config: ChartConfig = Object.fromEntries(
    series.map((s) => [s.key, { label: s.label, color: s.color }]),
  );
  const deitado = orientation === "barras";
  /* Cor por ponto é estado, e estado não se distribui entre séries: com mais de uma série a
     cor volta a ser identidade, senão duas séries sairiam da mesma cor na mesma categoria. */
  const corPorPonto = deitado || series.length === 1 ? colorOf : undefined;

  const tooltip = (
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
  );

  const barras = series.map((s, index) => (
    <Bar
      key={s.key}
      dataKey={s.key}
      name={s.label}
      fill={s.color ?? corDaSerie(index)}
      radius={deitado ? [0, 4, 4, 0] : [4, 4, 0, 0]}
      isAnimationActive={animate}
      maxBarSize={deitado ? 24 : 72}
    >
      {corPorPonto
        ? data.map((datum) => <Cell key={String(datum.category)} fill={corPorPonto(datum)} />)
        : null}
    </Bar>
  ));

  /*
   * `ReferenceLine` entra DEPOIS das barras: o recharts desenha na ordem dos filhos, e uma
   * linha declarada antes fica atrás da barra — some justamente na barra que a ultrapassa, que
   * é a única em que ela precisava ser vista.
   */
  /* Deitado o limite é vertical (corta o eixo X, o dos valores); em pé é horizontal. Os dois
     ternários saem daqui de dentro do JSX de propósito: aninhados dentro do `threshold ? (`
     eles viram a mesma expressão de três níveis que o lint reprova em todo o pacote. */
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
        fontSize: 11,
      }}
    />
  ) : null;

  if (deitado) {
    return (
      /*
       * Deitado, quem cresce com o número de categorias é a ALTURA, não a largura: uma
       * proporção fixa daria 8 etapas espremidas em 200px ou 2 etapas esticadas em 400px. A
       * altura é calculada, e a largura ocupa o card inteiro (é nela que o valor é lido).
       */
      <ChartContainer
        config={config}
        className={cx("w-full", className)}
        style={{ height: `${data.length * ALTURA_POR_CATEGORIA_PX + ALTURA_DE_MOLDURA_PX}px` }}
      >
        <RechartsBarChart
          data={data}
          layout="vertical"
          margin={{ top: 16, right: 16, left: 0, bottom: 0 }}
        >
          {/* Deitado, a grade útil é a VERTICAL: ela acompanha o eixo dos valores. */}
          <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
          <XAxis
            type="number"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) => formatValue(value)}
          />
          <YAxis
            type="category"
            dataKey="category"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width={larguraDoEixoDeCategoria(data)}
          />
          {tooltip}
          {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
          {barras}
          {linhaDeLimite}
        </RechartsBarChart>
      </ChartContainer>
    );
  }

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
        {tooltip}
        {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
        {barras}
        {linhaDeLimite}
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
