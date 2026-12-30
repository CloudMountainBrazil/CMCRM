import { useState } from "react";
import { formatCurrencyExactBRL } from "./currency.js";
import { formatCount } from "./number.js";

export interface EtapaDoFunil {
  stageId: string;
  key: string;
  label: string;
  count: number;
  value: number;
  valueByCurrency?: Record<string, number>;
}

/** Vai para a lista de Oportunidades com a mesma seleção que a barra mostra. */
export type ParametrosDaLista = Record<string, string>;

const negocios = (n: number) => `${formatCount(n)} ${n === 1 ? "negócio" : "negócios"}`;

/**
 * R4-3-010: o mesmo funil no Meu Dia, no Pipeline e nos Relatórios. Alterna valor e quantidade,
 * nunca soma moedas, e a maior etapa na medida escolhida ocupa a largura toda. A largura é tamanho
 * relativo, não taxa de conversão.
 */
export function FunilPorEtapa({
  stages,
  onAbrir,
  filtro = {},
}: {
  stages: EtapaDoFunil[];
  onAbrir: (parametros: ParametrosDaLista) => void;
  filtro?: ParametrosDaLista;
}) {
  const [medida, setMedida] = useState<"valor" | "quantidade">("valor");
  const moedas = [...new Set(stages.flatMap((s) => Object.keys(s.valueByCurrency ?? {})))].sort(
    (a, b) => (a === "BRL" ? -1 : b === "BRL" ? 1 : a.localeCompare(b)),
  );
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const moeda = escolhida && moedas.includes(escolhida) ? escolhida : (moedas[0] ?? "BRL");
  if (stages.length === 0) return null;

  const tamanho = (s: EtapaDoFunil) =>
    medida === "quantidade" ? s.count : (s.valueByCurrency?.[moeda] ?? 0);
  const maior = Math.max(...stages.map(tamanho)) || 1;
  const texto = (s: EtapaDoFunil) =>
    medida === "quantidade" ? negocios(s.count) : formatCurrencyExactBRL(tamanho(s), moeda);
  const abrir = (s: EtapaDoFunil) =>
    onAbrir({
      ...filtro,
      view: "tabela",
      etapa: s.stageId,
      ...(medida === "valor" && moedas.length > 0 ? { moeda } : {}),
    });

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Medida do funil"
          className="inline-flex overflow-hidden rounded-lg border border-border"
        >
          {(["valor", "quantidade"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={medida === m}
              onClick={() => setMedida(m)}
              className={`min-h-8 px-3 type-button-sm ${medida === m ? "bg-accent text-accent-contrast" : "bg-surface text-text-soft hover:bg-neutral-100"}`}
            >
              {m === "valor" ? "Valor" : "Quantidade"}
            </button>
          ))}
        </div>
        {medida === "valor" && moedas.length > 1 ? (
          <select
            aria-label="Moeda do funil"
            value={moeda}
            onChange={(e) => setEscolhida(e.target.value)}
            className="min-h-8 rounded-lg border border-border-strong bg-surface px-2 type-aux text-text"
          >
            {moedas.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <ul aria-label="Funil por etapa" className="flex flex-col gap-1">
        {stages.map((s) => (
          <li key={s.stageId}>
            <button
              type="button"
              onClick={() => abrir(s)}
              aria-label={`${s.label}: ${texto(s)}. Abrir a lista`}
              className="flex min-h-11 w-full flex-col gap-1 rounded-md px-1.5 py-1 text-left hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex items-baseline justify-between gap-2 type-aux">
                <span className="min-w-0 break-words text-text-muted">{s.label}</span>
                <span className="whitespace-nowrap font-semibold text-text tabular-nums">
                  {texto(s)}
                </span>
              </span>
              <span aria-hidden="true" className="flex h-2 justify-center rounded-full bg-mist">
                <span
                  className="block h-full rounded-full bg-accent"
                  style={{ width: `${(tamanho(s) / maior) * 100}%` }}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
