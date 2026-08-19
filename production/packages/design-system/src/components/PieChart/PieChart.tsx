import { Cell, LabelList, Pie, PieChart as RechartsPieChart } from "recharts";
import { cx } from "../../utils/cx";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "../ChartContainer/ChartContainer";

/*
 * Fase 10 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3) — adaptação de
 * `sized-pie-chart` (21st.dev, @LegionWebDev, código-fonte real arquivado em
 * docs/reference/21stdev-sources/sized-pie-chart.md). Mecânica real preservada tal qual
 * confirmada por screenshot da página do componente (não é uma pizza comum): cada fatia é
 * renderizada como um <Pie> independente com raio INTERNO fixo e raio EXTERNO crescente
 * (baseRadius + índice × sizeIncrement) sobre o dado ordenado do menor para o maior valor —
 * efeito "pinwheel" escalonado. `startAngle`/`endAngle` de cada fatia vêm do percentual
 * acumulado das fatias anteriores (mesmo cálculo do original), não de uma divisão simples de
 * 360° pelo número de fatias.
 */

export interface PieSlice {
  key: string;
  label: string;
  value: number;
  /** Cor da fatia — tipicamente `var(--chart-N)`. Sem valor, cai no ciclo de --chart-1..6 (ver DistributionPieChart). */
  color?: string;
}

export interface PieChartProps {
  data: PieSlice[];
  formatValue?: (value: number) => string;
  className?: string;
  /** Raio interno, igual para todas as fatias (mecânica real do componente original). */
  innerRadius?: number;
  /** Raio externo da menor fatia (ordenada por valor). */
  baseRadius?: number;
  /** Incremento de raio externo por posição na ordem crescente. */
  sizeIncrement?: number;
  cornerRadius?: number;
  showLegend?: boolean;
  /**
   * Entrada animada das fatias (padrão real do recharts). Desligada nos testes deste
   * componente — jsdom não roda a animação de montagem do `<Pie>` (fica presa no estado
   * inicial, sem `<path>` real), achado real ao validar esta fase; ver `PieChart.test.tsx`.
   */
  animate?: boolean;
}

const DEFAULT_INNER_RADIUS = 30;
const DEFAULT_BASE_RADIUS = 50;
const DEFAULT_SIZE_INCREMENT = 10;
const DEFAULT_CORNER_RADIUS = 4;

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

/**
 * Primitivo genérico — reaproveitável em qualquer tela que precise de uma distribuição em
 * pizza (mesmo espírito de `FunnelChart`/`PipelineFunnelChart` neste pacote: o primitivo fica
 * livre de domínio, o wrapper de domínio — `DistributionPieChart` — aplica a paleta/formatação
 * padrão do CMCRM).
 */
export function PieChart({
  data,
  formatValue = defaultFormatValue,
  className,
  innerRadius = DEFAULT_INNER_RADIUS,
  baseRadius = DEFAULT_BASE_RADIUS,
  sizeIncrement = DEFAULT_SIZE_INCREMENT,
  cornerRadius = DEFAULT_CORNER_RADIUS,
  showLegend = true,
  animate = true,
}: PieChartProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (data.length === 0 || total <= 0) return null;

  // Ordem ascendente por valor (a menor fatia primeiro) — é essa ordem que dirige o raio
  // externo crescente. `slice()` antes de `sort()` para nunca mutar o array recebido via prop.
  const sorted = data.slice().sort((a, b) => a.value - b.value);

  const config: ChartConfig = Object.fromEntries(
    data.map((d) => [d.key, { label: d.label, color: d.color }]),
  );

  let cumulative = 0;
  const arcs = sorted.map((slice, index) => {
    const startAngle = (cumulative / total) * 360;
    cumulative += slice.value;
    const endAngle = (cumulative / total) * 360;
    return { slice, index, startAngle, endAngle };
  });

  return (
    <div className={cx("flex flex-col items-center gap-2", className)}>
      {/*
        `w-full` é essencial aqui (achado real ao validar esta fase no navegador real — jsdom
        não pega isso, `initialDimension` mascara o problema nos testes): o wrapper externo
        usa `items-center` (para centralizar a legenda abaixo), o que faz um filho flex
        encolher para largura de conteúdo (0, já que o `ResponsiveContainer` do recharts não
        tem conteúdo próprio antes de medir) — sem `w-full`, `aspect-square` calcula altura
        sobre uma largura 0 e o gráfico nunca aparece, só a legenda embaixo.
      */}
      <ChartContainer
        config={config}
        className="[&_.recharts-text]:fill-surface mx-auto aspect-square max-h-[260px] w-full max-w-[260px]"
      >
        <RechartsPieChart>
          <ChartTooltip
            content={
              <ChartTooltipContent
                hideLabel
                formatter={(value, _name, item) => (
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="text-text-muted">
                      {(item?.payload as PieSlice | undefined)?.label ?? String(_name)}
                    </span>
                    <span className="font-mono font-medium text-text tabular-nums">
                      {formatValue(Number(value))}
                    </span>
                  </div>
                )}
              />
            }
          />
          {arcs.map(({ slice, index, startAngle, endAngle }) => (
            <Pie
              key={slice.key}
              data={[slice]}
              nameKey="label"
              dataKey="value"
              innerRadius={innerRadius}
              outerRadius={baseRadius + index * sizeIncrement}
              cornerRadius={cornerRadius}
              startAngle={startAngle}
              endAngle={endAngle}
              isAnimationActive={animate}
            >
              <Cell fill={slice.color ?? "var(--chart-1)"} />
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
      </ChartContainer>
      {showLegend ? (
        // Legenda própria (não `ChartLegend`/`RechartsPrimitive.Legend`): a mecânica pinwheel
        // renderiza N `<Pie>` independentes (1 por fatia, ver comentário no topo do arquivo), e
        // a auto-detecção de payload do Legend do recharts é pensada para 1 `<Pie>` com N
        // fatias — com N `<Pie>` de 1 fatia cada, o Legend nativo não resolve os rótulos
        // corretamente (achado real desta fase). Uma legenda simples em divs, sobre o mesmo
        // `data`/cores já calculados aqui, é mais previsível e não depende da heurística interna
        // do recharts para este caso.
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {data.map((d) => (
            <span
              key={d.key}
              className="flex items-center gap-1.5 font-sans text-[11px] text-text-muted"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: d.color }}
              />
              {d.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

PieChart.displayName = "PieChart";

export interface DistributionSlice {
  key: string;
  label: string;
  value: number;
}

export interface DistributionPieChartProps {
  slices: DistributionSlice[];
  formatValue?: (value: number) => string;
  className?: string;
  animate?: boolean;
}

const DISTRIBUTION_COLORS = [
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

/**
 * Wrapper de domínio — aplica a paleta padrão (`--chart-1..6`, cíclica) e a formatação BRL
 * padrão do CMCRM sobre o primitivo `PieChart`. Deliberadamente genérico o bastante para
 * várias telas (doc 12 §3 Fase 10): distribuição de oportunidades por estágio/origem/
 * equipe/vendedor em Relatórios, e composição de produtos de uma proposta — todas reduzem à
 * mesma forma `{key,label,value}[]`, não precisam de um wrapper por tela.
 */
export function DistributionPieChart({
  slices,
  formatValue = defaultFormatBRL,
  className,
  animate,
}: DistributionPieChartProps) {
  const data: PieSlice[] = slices.map((slice, index) => ({
    ...slice,
    color: DISTRIBUTION_COLORS[index % DISTRIBUTION_COLORS.length],
  }));

  return <PieChart data={data} formatValue={formatValue} className={className} animate={animate} />;
}

DistributionPieChart.displayName = "DistributionPieChart";
