import { cx } from "../../utils/cx";

/*
 * KPI com sparkline (design/app-shell-meu-dia-v1.html `.stat-tile`/
 * `.stat-spark`/`.meter-tile`) — introduzido na Fase 6 (Meu Dia) para a
 * faixa de KPIs de doc 05 §9.2. `viewBox="0 0 64 22"` e a divisão
 * track/head/dot replicam o wireframe quase 1:1 (decisão estrutural 5 do
 * doc 08: portar comportamento visual do HTML de referência).
 */
export interface SparklineProps {
  /** Série de valores (qualquer escala) — normalizada internamente para o viewBox 64x22. */
  points: number[];
  className?: string;
}

function normalize(points: number[]): string {
  if (points.length === 0) return "";
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Serie constante (inclusive todo-zero) nao tem variacao para desenhar: `range` colapsaria
  // para 0 e, sem esta guarda, o fallback `|| 1` nivelava todo ponto em y=20 -- uma linha reta
  // de ponta a ponta que o olho le como "cartao cheio" mesmo sem informacao nenhuma por tras.
  if (max === min) return "";
  const range = max - min;
  const stepX = 64 / (points.length - 1 || 1);
  return points
    .map((value, index) => {
      const x = index * stepX;
      // eixo Y invertido (SVG cresce para baixo); 2px de margem em cada borda.
      const y = 20 - ((value - min) / range) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

/** Quantos pontos finais saem na cor de destaque — o "agora" da série. */
const HEAD_POINTS = 3;

export function Sparkline({ points, className }: SparklineProps) {
  const allCoords = normalize(points);
  /*
   * ⚠ O trecho destacado é o SUFIXO das coordenadas já calculadas, não uma segunda
   * normalização.
   *
   * Era `normalize(points.slice(-3))`, e isso desenhava uma linha INDEPENDENTE: `normalize`
   * recalcula min/max sobre o que recebe e espalha os pontos pelos 64 de largura, então os três
   * últimos valores saíam noutra escala vertical e ocupando o gráfico inteiro. O resultado eram
   * duas curvas divergentes — a cinza (a série real) e uma azul que não era trecho de curva
   * nenhuma —, e o olho lê as duas como se fossem duas séries comparadas.
   *
   * Passou despercebido enquanto só o Meu Dia desenhava sparkline; a Fase 2 do doc 21 leva a
   * série para mais quatro faixas e o defeito aparece em todo cartão com histórico.
   */
  const coords = allCoords ? allCoords.split(" ") : [];
  const headCoords = coords.slice(-HEAD_POINTS).join(" ");
  const last = points.length > 0 ? points[points.length - 1]! : 0;
  // Sem coordenadas (serie vazia OU constante) nao ha "ultimo ponto" para ancorar o dot -- o
  // fallback antigo ("64,10") desenhava uma bolinha no meio do cartao sem linha nenhuma
  // chegando nela, exatamente o "traco que parece informacao" que este componente existe
  // para evitar.
  const lastCoord = coords.at(-1);

  return (
    <svg
      className={cx("h-[22px] w-full", className)}
      viewBox="0 0 64 22"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {lastCoord ? (
        <>
          <polyline
            points={allCoords}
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
        </>
      ) : null}
      <title>{`Últimos ${points.length} pontos, valor atual ${last}`}</title>
    </svg>
  );
}

export interface StatTileProps {
  label: string;
  value: string;
  delta?: { text: string; trend: "positivo" | "negativo" };
  sparklinePoints?: number[];
  className?: string;
}

const deltaTrendClasses: Record<"positivo" | "negativo", string> = {
  positivo: "text-success",
  negativo: "text-danger",
};

export function StatTile({ label, value, delta, sparklinePoints, className }: StatTileProps) {
  return (
    <div
      className={cx(
        "flex flex-col gap-1 rounded-ds border border-border bg-surface px-3 py-2.5",
        className,
      )}
    >
      <span className="font-sans text-[10.5px] font-medium text-text-muted">{label}</span>
      <div className="flex items-end justify-between gap-2">
        <span className="font-sans text-lg font-semibold text-text">{value}</span>
        {delta ? (
          <span
            className={cx("font-sans text-[10.5px] font-semibold", deltaTrendClasses[delta.trend])}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {sparklinePoints ? <Sparkline points={sparklinePoints} className="mt-0.5" /> : null}
    </div>
  );
}

export interface MeterTileProps {
  label: string;
  valueLabel: string;
  pct: number;
  caption: string;
  className?: string;
}

export function MeterTile({ label, valueLabel, pct, caption, className }: MeterTileProps) {
  const clampedPct = Math.min(100, Math.max(0, pct));
  return (
    <div
      className={cx(
        "flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5",
        className,
      )}
    >
      <div className="flex items-baseline justify-between">
        <span className="font-sans text-[10.5px] font-medium text-text-muted">{label}</span>
        <span className="font-sans text-[15px] font-semibold text-text">{valueLabel}</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-mist"
        role="progressbar"
        aria-valuenow={clampedPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${clampedPct}%` }} />
      </div>
      <span className="font-sans text-[10px] text-text-muted">{caption}</span>
    </div>
  );
}
