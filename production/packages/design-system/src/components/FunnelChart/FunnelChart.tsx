import { motion, useSpring, useTransform } from "motion/react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { cx } from "../../utils/cx";

/*
 * Funil de conversão (Fase 9, docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §2/§3) —
 * adaptado de `funnel-chart-five` (21st.dev, `@bklitai`). Trocas feitas: `"use client"`
 * removido (resíduo de Next.js App Router, sem efeito em Vite/TanStack Router); `cn`
 * (clsx+tailwind-merge locais) -> `cx` (utils/cx.ts, já usado por todo o pacote, mesmo
 * `tailwind-merge` por baixo); `text-foreground` -> `text-text`; `text-muted-foreground` ->
 * `text-text-muted`; `bg-foreground`/`text-background` (pill de percentual, cores invertidas)
 * -> `bg-text`/`text-surface` (mesma inversão real: --text e --surface já têm contraste AA
 * verificado entre si, ver tokens.css); `var(--color-muted)` (banda de grade, não existe no
 * design-system real) -> `var(--neutral-100)`, mesmo mapeamento já usado por `ChartContainer`
 * (Fase 8) para o equivalente `--muted` do shadcn. `var(--chart-1..5)`/`var(--chart-grid)`/
 * `var(--chart-line-primary)` já batem 1:1 com os tokens reais (Fase 8) — nenhuma troca
 * necessária nesses. `motion`/`clsx` já são dependência real do pacote desde a Fase 8.
 * Geometria (hSegmentPath/vSegmentPath, física de spring) mantida verbatim — nenhum token
 * de cor ali, só matemática de SVG.
 */

// ─── PatternLines ────────────────────────────────────────────────────────────

export interface PatternLinesProps {
  id: string;
  width?: number;
  height?: number;
  stroke?: string;
  strokeWidth?: number;
  orientation?: ("diagonal" | "horizontal" | "vertical")[];
  background?: string;
}

export function PatternLines({
  id,
  width = 6,
  height = 6,
  stroke = "var(--chart-line-primary)",
  strokeWidth = 1,
  orientation = ["diagonal"],
  background,
}: PatternLinesProps) {
  const paths: string[] = [];

  for (const o of orientation) {
    if (o === "diagonal") {
      paths.push(`M0,${height}l${width},${-height}`);
      paths.push(`M${-width / 4},${height / 4}l${width / 2},${-height / 2}`);
      paths.push(`M${(3 * width) / 4},${height + height / 4}l${width / 2},${-height / 2}`);
    } else if (o === "horizontal") {
      paths.push(`M0,${height / 2}l${width},0`);
    } else if (o === "vertical") {
      paths.push(`M${width / 2},0l0,${height}`);
    }
  }

  return (
    <pattern id={id} width={width} height={height} patternUnits="userSpaceOnUse">
      {background && <rect width={width} height={height} fill={background} />}
      <path
        d={paths.join(" ")}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="square"
      />
    </pattern>
  );
}

PatternLines.displayName = "PatternLines";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface FunnelGradientStop {
  offset: string | number;
  color: string;
}

export interface FunnelStage {
  label: string;
  value: number;
  displayValue?: string;
  color?: string;
  gradient?: FunnelGradientStop[];
}

export interface FunnelChartProps {
  data: FunnelStage[];
  orientation?: "horizontal" | "vertical";
  color?: string;
  layers?: number;
  className?: string;
  style?: CSSProperties;
  showPercentage?: boolean;
  showValues?: boolean;
  showLabels?: boolean;
  hoveredIndex?: number | null;
  onHoverChange?: (index: number | null) => void;
  formatPercentage?: (pct: number) => string;
  formatValue?: (value: number) => string;
  staggerDelay?: number;
  gap?: number;
  renderPattern?: (id: string, color: string) => ReactNode;
  edges?: "curved" | "straight";
  labelLayout?: "spread" | "grouped";
  labelOrientation?: "vertical" | "horizontal";
  labelAlign?: "center" | "start" | "end";
  grid?:
    | boolean
    | {
        bands?: boolean;
        bandColor?: string;
        lines?: boolean;
        lineColor?: string;
        lineOpacity?: number;
        lineWidth?: number;
      };
}

// ─── Defaults ────────────────────────────────────────────────────────────────

const fmtPct = (p: number) => `${Math.round(p)}%`;
const fmtVal = (v: number) => v.toLocaleString("pt-BR");

const springConfig = { stiffness: 120, damping: 20, mass: 1 };
const hoverSpring = { stiffness: 300, damping: 24 };

// ─── SVG Helpers ─────────────────────────────────────────────────────────────

function hSegmentPath(
  normStart: number,
  normEnd: number,
  segW: number,
  H: number,
  layerScale: number,
  straight = false,
) {
  const my = H / 2;
  const h0 = normStart * H * 0.44 * layerScale;
  const h1 = normEnd * H * 0.44 * layerScale;

  if (straight) {
    return `M 0 ${my - h0} L ${segW} ${my - h1} L ${segW} ${my + h1} L 0 ${my + h0} Z`;
  }

  const cx0 = segW * 0.55;
  const top = `M 0 ${my - h0} C ${cx0} ${my - h0}, ${segW - cx0} ${my - h1}, ${segW} ${my - h1}`;
  const bot = `L ${segW} ${my + h1} C ${segW - cx0} ${my + h1}, ${cx0} ${my + h0}, 0 ${my + h0}`;
  return `${top} ${bot} Z`;
}

function vSegmentPath(
  normStart: number,
  normEnd: number,
  segH: number,
  W: number,
  layerScale: number,
  straight = false,
) {
  const mx = W / 2;
  const w0 = normStart * W * 0.44 * layerScale;
  const w1 = normEnd * W * 0.44 * layerScale;

  if (straight) {
    return `M ${mx - w0} 0 L ${mx - w1} ${segH} L ${mx + w1} ${segH} L ${mx + w0} 0 Z`;
  }

  const cy = segH * 0.55;
  const left = `M ${mx - w0} 0 C ${mx - w0} ${cy}, ${mx - w1} ${segH - cy}, ${mx - w1} ${segH}`;
  const right = `L ${mx + w1} ${segH} C ${mx + w1} ${segH - cy}, ${mx + w0} ${cy}, ${mx + w0} 0`;
  return `${left} ${right} Z`;
}

// ─── Animated Ring ───────────────────────────────────────────────────────────

function HRing({
  d,
  color,
  fill,
  opacity,
  hovered,
  ringIndex,
  totalRings,
}: {
  d: string;
  color: string;
  fill?: string;
  opacity: number;
  hovered: boolean;
  ringIndex: number;
  totalRings: number;
}) {
  const extraScale = 1 + (ringIndex / Math.max(totalRings - 1, 1)) * 0.12;
  const ringSpring = { stiffness: 300 - ringIndex * 60, damping: 24 - ringIndex * 3 };
  const scaleY = useSpring(1, ringSpring);

  useEffect(() => {
    scaleY.set(hovered ? extraScale : 1);
  }, [hovered, scaleY, extraScale]);

  return (
    <motion.path
      d={d}
      fill={fill ?? color}
      opacity={opacity}
      style={{ scaleY, transformOrigin: "center center" }}
    />
  );
}

function VRing({
  d,
  color,
  fill,
  opacity,
  hovered,
  ringIndex,
  totalRings,
}: {
  d: string;
  color: string;
  fill?: string;
  opacity: number;
  hovered: boolean;
  ringIndex: number;
  totalRings: number;
}) {
  const extraScale = 1 + (ringIndex / Math.max(totalRings - 1, 1)) * 0.12;
  const ringSpring = { stiffness: 300 - ringIndex * 60, damping: 24 - ringIndex * 3 };
  const scaleX = useSpring(1, ringSpring);

  useEffect(() => {
    scaleX.set(hovered ? extraScale : 1);
  }, [hovered, scaleX, extraScale]);

  return (
    <motion.path
      d={d}
      fill={fill ?? color}
      opacity={opacity}
      style={{ scaleX, transformOrigin: "center center" }}
    />
  );
}

// ─── Animated Segments ───────────────────────────────────────────────────────

function HSegment({
  index,
  normStart,
  normEnd,
  segW,
  fullH,
  color,
  layers,
  staggerDelay,
  hovered,
  dimmed,
  renderPattern,
  straight,
  gradientStops,
}: {
  index: number;
  normStart: number;
  normEnd: number;
  segW: number;
  fullH: number;
  color: string;
  layers: number;
  staggerDelay: number;
  hovered: boolean;
  dimmed: boolean;
  renderPattern?: (id: string, color: string) => ReactNode;
  straight: boolean;
  gradientStops?: FunnelGradientStop[];
}) {
  const patternId = `funnel-h-pattern-${index}`;
  const gradientId = `funnel-h-grad-${index}`;
  const growProgress = useSpring(0, springConfig);
  const entranceScaleX = useTransform(growProgress, [0, 1], [0, 1]);
  const entranceScaleY = useTransform(growProgress, [0, 1], [0, 1]);
  const dimOpacity = useSpring(1, hoverSpring);

  useEffect(() => {
    dimOpacity.set(dimmed ? 0.4 : 1);
  }, [dimmed, dimOpacity]);

  useEffect(() => {
    const timeout = setTimeout(() => growProgress.set(1), index * staggerDelay * 1000);
    return () => clearTimeout(timeout);
  }, [growProgress, index, staggerDelay]);

  const rings = Array.from({ length: layers }, (_, l) => {
    const scale = 1 - (l / layers) * 0.35;
    const opacity = 0.18 + (l / (layers - 1 || 1)) * 0.65;
    return { d: hSegmentPath(normStart, normEnd, segW, fullH, scale, straight), opacity };
  });

  return (
    <motion.div
      className="pointer-events-none relative shrink-0 overflow-visible"
      style={{ width: segW, height: fullH, zIndex: hovered ? 10 : 1, opacity: dimOpacity }}
    >
      <motion.div
        className="absolute inset-0 overflow-visible"
        style={{ scaleX: entranceScaleX, scaleY: entranceScaleY, transformOrigin: "left center" }}
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          role="presentation"
          viewBox={`0 0 ${segW} ${fullH}`}
        >
          <defs>
            {gradientStops && (
              <linearGradient id={gradientId} x1="0" x2="1" y1="0" y2="0">
                {gradientStops.map((stop) => (
                  <stop
                    key={`${stop.offset}-${stop.color}`}
                    offset={typeof stop.offset === "number" ? `${stop.offset * 100}%` : stop.offset}
                    stopColor={stop.color}
                  />
                ))}
              </linearGradient>
            )}
            {renderPattern?.(patternId, color)}
          </defs>
          {rings.map((r, i) => {
            const isInnermost = i === rings.length - 1;
            let ringFill: string | undefined;
            if (isInnermost && renderPattern) {
              ringFill = `url(#${patternId})`;
            } else if (isInnermost && gradientStops) {
              ringFill = `url(#${gradientId})`;
            }
            return (
              <HRing
                color={color}
                d={r.d}
                fill={ringFill}
                hovered={hovered}
                key={`h-ring-${r.opacity.toFixed(2)}`}
                opacity={r.opacity}
                ringIndex={i}
                totalRings={layers}
              />
            );
          })}
        </svg>
      </motion.div>
    </motion.div>
  );
}

function VSegment({
  index,
  normStart,
  normEnd,
  segH,
  fullW,
  color,
  layers,
  staggerDelay,
  hovered,
  dimmed,
  renderPattern,
  straight,
  gradientStops,
}: {
  index: number;
  normStart: number;
  normEnd: number;
  segH: number;
  fullW: number;
  color: string;
  layers: number;
  staggerDelay: number;
  hovered: boolean;
  dimmed: boolean;
  renderPattern?: (id: string, color: string) => ReactNode;
  straight: boolean;
  gradientStops?: FunnelGradientStop[];
}) {
  const patternId = `funnel-v-pattern-${index}`;
  const gradientId = `funnel-v-grad-${index}`;
  const growProgress = useSpring(0, springConfig);
  const entranceScaleY = useTransform(growProgress, [0, 1], [0, 1]);
  const entranceScaleX = useTransform(growProgress, [0, 1], [0, 1]);
  const dimOpacity = useSpring(1, hoverSpring);

  useEffect(() => {
    dimOpacity.set(dimmed ? 0.4 : 1);
  }, [dimmed, dimOpacity]);

  useEffect(() => {
    const timeout = setTimeout(() => growProgress.set(1), index * staggerDelay * 1000);
    return () => clearTimeout(timeout);
  }, [growProgress, index, staggerDelay]);

  const rings = Array.from({ length: layers }, (_, l) => {
    const scale = 1 - (l / layers) * 0.35;
    const opacity = 0.18 + (l / (layers - 1 || 1)) * 0.65;
    return { d: vSegmentPath(normStart, normEnd, segH, fullW, scale, straight), opacity };
  });

  return (
    <motion.div
      className="pointer-events-none relative shrink-0 overflow-visible"
      style={{ width: fullW, height: segH, zIndex: hovered ? 10 : 1, opacity: dimOpacity }}
    >
      <motion.div
        className="absolute inset-0 overflow-visible"
        style={{ scaleY: entranceScaleY, scaleX: entranceScaleX, transformOrigin: "center top" }}
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          role="presentation"
          viewBox={`0 0 ${fullW} ${segH}`}
        >
          <defs>
            {gradientStops && (
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                {gradientStops.map((stop) => (
                  <stop
                    key={`${stop.offset}-${stop.color}`}
                    offset={typeof stop.offset === "number" ? `${stop.offset * 100}%` : stop.offset}
                    stopColor={stop.color}
                  />
                ))}
              </linearGradient>
            )}
            {renderPattern?.(patternId, color)}
          </defs>
          {rings.map((r, i) => {
            const isInnermost = i === rings.length - 1;
            let ringFill: string | undefined;
            if (isInnermost && renderPattern) {
              ringFill = `url(#${patternId})`;
            } else if (isInnermost && gradientStops) {
              ringFill = `url(#${gradientId})`;
            }
            return (
              <VRing
                color={color}
                d={r.d}
                fill={ringFill}
                hovered={hovered}
                key={`v-ring-${r.opacity.toFixed(2)}`}
                opacity={r.opacity}
                ringIndex={i}
                totalRings={layers}
              />
            );
          })}
        </svg>
      </motion.div>
    </motion.div>
  );
}

// ─── Label Overlay ───────────────────────────────────────────────────────────

function SegmentLabel({
  stage,
  pct,
  isHorizontal,
  showValues,
  showPercentage,
  showLabels,
  formatPercentage,
  formatValue,
  index,
  staggerDelay,
  layout = "spread",
  orientation,
  align = "center",
}: {
  stage: FunnelStage;
  pct: number;
  isHorizontal: boolean;
  showValues: boolean;
  showPercentage: boolean;
  showLabels: boolean;
  formatPercentage: (p: number) => string;
  formatValue: (v: number) => string;
  index: number;
  staggerDelay: number;
  layout?: "spread" | "grouped";
  orientation?: "vertical" | "horizontal";
  align?: "center" | "start" | "end";
}) {
  const display = stage.displayValue ?? formatValue(stage.value);

  const valueEl = showValues && (
    <span className="whitespace-nowrap font-semibold text-text text-sm">{display}</span>
  );
  const pctEl = showPercentage && (
    <span className="rounded-full bg-text px-3 py-1 font-bold text-surface text-xs shadow-ds-card">
      {formatPercentage(pct)}
    </span>
  );
  const labelEl = showLabels && (
    <span className="whitespace-nowrap font-medium text-text-muted text-xs">{stage.label}</span>
  );

  if (layout === "spread") {
    return (
      <motion.div
        animate={{ opacity: 1 }}
        className={cx(
          "absolute inset-0 flex",
          isHorizontal ? "flex-col items-center" : "flex-row items-center",
        )}
        initial={{ opacity: 0 }}
        transition={{ delay: index * staggerDelay + 0.25, duration: 0.35, ease: "easeOut" }}
      >
        {isHorizontal ? (
          <>
            {/*
             * Feedback do dono (F01, doc 21): no Meu Dia o valor em R$ aparecia cortado na
             * horizontal e o nome da etapa cortado pela metade. A faixa de rótulo era `16%`
             * da altura do funil — e o funil desta tela usa `aspect-ratio: 10/1` (achatado
             * duas vezes a pedido dele, ver `PipelineFunnelChart`). Numa coluna de 800px isso
             * dá 80px de altura, e 16% = 12.8px para um texto de 14px/linha 20px: o texto é
             * maior que a faixa que deveria contê-lo e sobra para fora, onde o container de
             * rolagem horizontal da tela o clipa.
             *
             * O piso em `rem` preserva o visual dos funis altos (onde 16% já é maior que o
             * texto) e só age exatamente no caso que produziu o defeito. São dois pisos
             * diferentes porque as duas faixas medem coisas diferentes: o valor é `text-sm`
             * (linha de 20px) mais `pb-1`, dá 1.5rem; a etiqueta é `text-xs` (linha de 16px)
             * mais `pt-1`, dá 1.25rem. Medido: com 1.25rem nas duas, os valores em R$ ainda
             * escapavam ~4px da caixa — o padding não cabia no piso.
             */}
            <div className="flex h-[max(16%,1.5rem)] items-end justify-center pb-1">{valueEl}</div>
            <div className="flex flex-1 items-center justify-center">{pctEl}</div>
            <div className="flex h-[max(16%,1.25rem)] items-start justify-center pt-1">
              {labelEl}
            </div>
          </>
        ) : (
          <>
            <div className="flex w-[16%] items-center justify-end pr-2">{valueEl}</div>
            <div className="flex flex-1 items-center justify-center">{pctEl}</div>
            <div className="flex w-[16%] items-center justify-start pl-2">{labelEl}</div>
          </>
        )}
      </motion.div>
    );
  }

  // Layout agrupado
  const resolvedOrientation = orientation ?? (isHorizontal ? "vertical" : "horizontal");
  const isVerticalStack = resolvedOrientation === "vertical";

  const justifyMap = {
    start: "justify-start",
    center: "justify-center",
    end: "justify-end",
  } as const;
  const itemsMap = { start: "items-start", center: "items-center", end: "items-end" } as const;

  return (
    <motion.div
      animate={{ opacity: 1 }}
      className={cx(
        "absolute inset-0 flex",
        isHorizontal
          ? cx("flex-col items-center", justifyMap[align])
          : cx("flex-row items-center", justifyMap[align]),
      )}
      initial={{ opacity: 0 }}
      style={{ padding: isHorizontal ? "8% 0" : "0 8%" }}
      transition={{ delay: index * staggerDelay + 0.25, duration: 0.35, ease: "easeOut" }}
    >
      <div
        className={cx(
          "flex gap-1.5",
          isVerticalStack
            ? cx("flex-col", itemsMap[isHorizontal ? "center" : align])
            : cx("flex-row", itemsMap.center),
        )}
      >
        {valueEl}
        {pctEl}
        {labelEl}
      </div>
    </motion.div>
  );
}

// ─── FunnelChart ─────────────────────────────────────────────────────────────

export function FunnelChart({
  data,
  orientation = "horizontal",
  color = "var(--chart-1)",
  layers = 3,
  className,
  style,
  showPercentage = true,
  showValues = true,
  showLabels = true,
  hoveredIndex: hoveredIndexProp,
  onHoverChange,
  formatPercentage = fmtPct,
  formatValue = fmtVal,
  staggerDelay = 0.12,
  gap = 4,
  renderPattern,
  edges = "curved",
  labelLayout = "spread",
  labelOrientation,
  labelAlign = "center",
  grid: gridProp = false,
}: FunnelChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [sz, setSz] = useState({ w: 0, h: 0 });
  const [internalHoveredIndex, setInternalHoveredIndex] = useState<number | null>(null);

  const isControlled = hoveredIndexProp !== undefined;
  const hoveredIndex = isControlled ? hoveredIndexProp : internalHoveredIndex;
  const setHoveredIndex = useCallback(
    (index: number | null) => {
      if (isControlled) {
        onHoverChange?.(index);
      } else {
        setInternalHoveredIndex(index);
      }
    },
    [isControlled, onHoverChange],
  );

  const measure = useCallback(() => {
    if (!ref.current) return;
    const { width: w, height: h } = ref.current.getBoundingClientRect();
    if (w > 0 && h > 0) setSz({ w, h });
  }, []);

  useEffect(() => {
    measure();
    // jsdom 30 (ambiente de teste, `vitest.config.ts`) ainda não implementa
    // `ResizeObserver` — sem esta guarda, todo teste que monta o componente lançaria
    // `ReferenceError` antes mesmo de chegar à asserção. Em produção (navegador real)
    // este branch nunca é tomado.
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [measure]);

  if (!data.length) return null;

  // O original usa `first.value` (primeiro estágio) como máximo — assume que os dados já chegam ordenados
  // decrescentes (todo exemplo de demonstração do componente é assim). Achado real (Fase 9,
  // ao religar dado real que bate com a aba Oportunidades): um funil por estágio ATUAL
  // (contagem/valor de quem está literalmente em cada etapa agora, não cumulativo) não é
  // monotonicamente decrescente — um estágio do meio pode ter mais valor que o primeiro. Com
  // `first.value` como máximo isso gerava percentuais >100% e o envelope de um segmento
  // vazava para fora da própria coluna, sobrepondo o rótulo do vizinho. `Math.max(...)`
  // sobre TODOS os estágios mantém `norms`/`pct` sempre em [0, 1] independente da ordem dos
  // valores; `|| 1` evita NaN quando todos os estágios têm valor 0 (organização sem pipeline
  // ainda).
  const max = Math.max(...data.map((d) => d.value)) || 1;
  const n = data.length;
  const norms = data.map((d) => d.value / max);
  const horiz = orientation === "horizontal";
  const { w: W, h: H } = sz;

  const totalGap = gap * (n - 1);
  const segW = (W - (horiz ? totalGap : 0)) / n;
  const segH = (H - (horiz ? 0 : totalGap)) / n;

  // Configuração de grade
  const gridEnabled = gridProp !== false;
  const gridCfg = typeof gridProp === "object" ? gridProp : {};
  const showBands = gridEnabled && (gridCfg.bands ?? true);
  const bandColor = gridCfg.bandColor ?? "var(--neutral-100)";
  const showGridLines = gridEnabled && (gridCfg.lines ?? true);
  const gridLineColor = gridCfg.lineColor ?? "var(--chart-grid)";
  const gridLineOpacity = gridCfg.lineOpacity ?? 1;
  const gridLineWidth = gridCfg.lineWidth ?? 1;

  return (
    <div
      className={cx("relative w-full select-none overflow-visible", className)}
      ref={ref}
      style={{ aspectRatio: horiz ? "2.2 / 1" : "1 / 1.8", ...style }}
    >
      {W > 0 && H > 0 && (
        <>
          {/* Bandas de fundo da grade */}
          {gridEnabled && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
              preserveAspectRatio="none"
              role="presentation"
              viewBox={`0 0 ${W} ${H}`}
            >
              {showBands &&
                data.map((stage, i) => {
                  if (i % 2 !== 0) return null;
                  if (horiz) {
                    const x = (segW + gap) * i;
                    return (
                      <rect
                        fill={bandColor}
                        height={H}
                        key={`band-${stage.label}`}
                        width={segW}
                        x={x}
                        y={0}
                      />
                    );
                  }
                  const y = (segH + gap) * i;
                  return (
                    <rect
                      fill={bandColor}
                      height={segH}
                      key={`band-${stage.label}`}
                      width={W}
                      x={0}
                      y={y}
                    />
                  );
                })}
            </svg>
          )}

          {/* Segmentos */}
          <div
            className={cx(
              "absolute inset-0 flex overflow-visible",
              horiz ? "flex-row" : "flex-col",
            )}
            style={{ gap }}
          >
            {data.map((stage, i) => {
              const normStart = norms[i] ?? 0;
              const normEnd = norms[Math.min(i + 1, n - 1)] ?? 0;
              const firstStop = stage.gradient?.[0];
              const segColor = firstStop ? firstStop.color : (stage.color ?? color);

              return horiz ? (
                <HSegment
                  color={segColor}
                  dimmed={hoveredIndex !== null && hoveredIndex !== i}
                  fullH={H}
                  gradientStops={stage.gradient}
                  hovered={hoveredIndex === i}
                  index={i}
                  key={stage.label}
                  layers={layers}
                  normEnd={normEnd}
                  normStart={normStart}
                  renderPattern={renderPattern}
                  segW={segW}
                  staggerDelay={staggerDelay}
                  straight={edges === "straight"}
                />
              ) : (
                <VSegment
                  color={segColor}
                  dimmed={hoveredIndex !== null && hoveredIndex !== i}
                  fullW={W}
                  gradientStops={stage.gradient}
                  hovered={hoveredIndex === i}
                  index={i}
                  key={stage.label}
                  layers={layers}
                  normEnd={normEnd}
                  normStart={normStart}
                  renderPattern={renderPattern}
                  segH={segH}
                  staggerDelay={staggerDelay}
                  straight={edges === "straight"}
                />
              );
            })}
          </div>

          {/* Linhas de grade */}
          {gridEnabled && showGridLines && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
              preserveAspectRatio="none"
              role="presentation"
              viewBox={`0 0 ${W} ${H}`}
            >
              {Array.from({ length: n - 1 }, (_, i) => {
                const idx = i + 1;
                if (horiz) {
                  const x = segW * idx + gap * i + gap / 2;
                  return (
                    <line
                      key={`grid-${idx}`}
                      stroke={gridLineColor}
                      strokeOpacity={gridLineOpacity}
                      strokeWidth={gridLineWidth}
                      x1={x}
                      x2={x}
                      y1={0}
                      y2={H}
                    />
                  );
                }
                const y = segH * idx + gap * i + gap / 2;
                return (
                  <line
                    key={`grid-${idx}`}
                    stroke={gridLineColor}
                    strokeOpacity={gridLineOpacity}
                    strokeWidth={gridLineWidth}
                    x1={0}
                    x2={W}
                    y1={y}
                    y2={y}
                  />
                );
              })}
            </svg>
          )}

          {/* Sobreposição de rótulos — gatilhos de hover */}
          {data.map((stage, i) => {
            const pct = (stage.value / max) * 100;
            const posStyle: CSSProperties = horiz
              ? { left: (segW + gap) * i, width: segW, top: 0, height: H }
              : { top: (segH + gap) * i, height: segH, left: 0, width: W };
            const isDimmed = hoveredIndex !== null && hoveredIndex !== i;

            return (
              <motion.div
                animate={{ opacity: isDimmed ? 0.4 : 1 }}
                className="absolute cursor-pointer"
                key={`lbl-${stage.label}`}
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ ...posStyle, zIndex: 20 }}
                transition={{ type: "spring", stiffness: 300, damping: 24 }}
              >
                <SegmentLabel
                  align={labelAlign}
                  formatPercentage={formatPercentage}
                  formatValue={formatValue}
                  index={i}
                  isHorizontal={horiz}
                  layout={labelLayout}
                  orientation={labelOrientation}
                  pct={pct}
                  showLabels={showLabels}
                  showPercentage={showPercentage}
                  showValues={showValues}
                  stage={stage}
                  staggerDelay={staggerDelay}
                />
              </motion.div>
            );
          })}
        </>
      )}
    </div>
  );
}

FunnelChart.displayName = "FunnelChart";

// ─── PipelineFunnelChart (wrapper de domínio) ───────────────────────────────

/*
 * Decisão estrutural 8 do plano (§1.2): a tela nunca importa `FunnelChart` (o componente
 * genérico do 21st.dev adaptado) diretamente — importa este wrapper nomeado pelo que ele
 * representa no domínio do CRM. Mesmo padrão já usado por `StatTile`/`MeterTile` sobre
 * `Sparkline` neste mesmo pacote: o primitivo genérico fica reaproveitável, o wrapper aplica
 * a paleta/formatação padrão do CMCRM (moeda BRL, sequência de cores --chart-1..6).
 */

export interface PipelineFunnelStage {
  key: string;
  label: string;
  /** Valor em R$ — dirige a largura/percentual do funil (doc 12 §3 Fase 9, "estágio×valor"). */
  value: number;
}

export interface PipelineFunnelChartProps {
  stages: PipelineFunnelStage[];
  formatValue?: (value: number) => string;
  className?: string;
  /**
   * Proporção largura/altura do funil, formato CSS `aspect-ratio` (ex. `"10 / 1"`). Achado
   * real (proprietário do produto, ao ver o funil pela 1ª vez integrado): o padrão herdado
   * do componente original (`"2.2 / 1"`, pensado para um card isolado de marketing) fica
   * desproporcionalmente alto numa largura de card real do CMCRM (~980px → ~445px de altura,
   * maior que o resto do card inteiro). Ajustado 2x a pedido do proprietário do produto —
   * primeiro para `"6 / 1"` (~163px), ainda considerado grande, depois para `"10 / 1"`
   * (~98px, padrão atual), próximo da altura de um `StatTile` (~90px). Pode ser estreitado
   * ainda mais por tela via esta prop, sem tocar o componente genérico `FunnelChart`.
   */
  aspectRatio?: string;
}

const PIPELINE_FUNNEL_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];
const DEFAULT_ASPECT_RATIO = "10 / 1";

function defaultFormatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

export function PipelineFunnelChart({
  stages,
  formatValue = defaultFormatBRL,
  className,
  aspectRatio = DEFAULT_ASPECT_RATIO,
}: PipelineFunnelChartProps) {
  if (stages.length === 0) return null;

  const data: FunnelStage[] = stages.map((stage, index) => {
    const from = PIPELINE_FUNNEL_COLORS[index % PIPELINE_FUNNEL_COLORS.length]!;
    const to = PIPELINE_FUNNEL_COLORS[(index + 1) % PIPELINE_FUNNEL_COLORS.length]!;
    return {
      label: stage.label,
      value: stage.value,
      gradient: [
        { offset: "0%", color: from },
        { offset: "100%", color: to },
      ],
    };
  });

  return (
    <FunnelChart
      data={data}
      layers={3}
      formatValue={formatValue}
      className={className}
      /*
       * `minHeight` (F01, doc 21): com `aspect-ratio: 10/1`, a altura é refém da largura — numa
       * coluna estreita o funil encolhe até as duas faixas de rótulo e o selo de percentual não
       * caberem mais juntos. 5.5rem é a soma real do que precisa existir: 1.25rem de valor,
       * 1.25rem de etiqueta e o selo de percentual no meio, com folga.
       */
      style={{ aspectRatio, minHeight: "5.5rem" }}
    />
  );
}

PipelineFunnelChart.displayName = "PipelineFunnelChart";
