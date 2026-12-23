import type { DistributionSliceDto } from "../../api/analytics.js";
import { formatCurrencyBRL } from "../opportunities/format.js";

/** A mesma chave que a API usa para a fatia sem dado. */
const SEM_DADO = "__sem_dado__";

/**
 * 0174 — pipeline aberto por vertical, em barras. "Sem vertical" é linha explícita e vai por
 * último, em cinza: assim a soma das barras bate com o total.
 */
export function PipelinePorVertical({ slices }: { slices: DistributionSliceDto[] }) {
  const ordenadas = [...slices].sort(
    (a, b) => Number(a.key === SEM_DADO) - Number(b.key === SEM_DADO) || b.value - a.value,
  );
  const maior = Math.max(0, ...ordenadas.map((s) => s.value));
  return (
    <section className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
      <h4 className="text-sm font-bold text-text">Pipeline por vertical</h4>
      {ordenadas.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nenhum valor em aberto para mostrar.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {ordenadas.map((slice) => (
            <li
              key={slice.key}
              className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 font-sans text-xs"
            >
              <span className="truncate text-text" title={slice.label}>
                {slice.label}
              </span>
              <span aria-hidden="true" className="h-3.5">
                <span
                  className={`block h-full rounded ${slice.key === SEM_DADO ? "bg-inactive" : "bg-accent"}`}
                  style={{ width: `${maior > 0 ? (slice.value / maior) * 100 : 0}%` }}
                />
              </span>
              <span className="whitespace-nowrap font-semibold tabular-nums text-text">
                {formatCurrencyBRL(slice.value)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
