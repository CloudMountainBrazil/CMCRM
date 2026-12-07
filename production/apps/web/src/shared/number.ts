/**
 * **Formatadores numéricos únicos** — Fase 0 do doc 19 (Reinventário), entregável 4.
 *
 * `currency.ts` e `datetime.ts` já consolidaram moeda e data na Fase 2 do doc 18. O que
 * continuou espalhado — e o que o inventário do dono viu na tela — foi tudo o resto:
 *
 * **Percentual tinha 7 implementações locais divergentes**, e o problema não era só estilo:
 * metade recebia FRAÇÃO (0–1) e metade recebia PONTOS PERCENTUAIS (0–100), sem nada no nome
 * dizendo qual. `PipelinePage.tsx:51` fazia `${Math.round(v * 100)}%` enquanto
 * `PipelinePage.tsx:396` fazia `${v}%` — no mesmo arquivo. Passar o argumento errado dá um
 * número 100× errado que *parece* plausível (0,52 → "52%" contra 52 → "5200%"), então as duas
 * funções abaixo dizem a unidade no nome. Não existe versão "esperta" que adivinhe pela ordem
 * de grandeza: adivinhar erraria justamente em 1,0 (100% ou 1%?).
 *
 * **Score sem escala.** A tela mostrava `48`, `52`, `58` sozinhos, sem dizer 48 de quanto —
 * achado literal do dono. `formatScore` devolve as duas partes separadas, para o `KpiCard`
 * poder renderizar a escala na tipografia de rótulo, ao lado do número; `formatScoreInline`
 * existe para onde não cabe um KpiCard (célula de tabela, texto corrido).
 *
 * **Número abreviado.** `formatCurrencyBRL` já abrevia acima de mil; contagens puras não
 * tinham equivalente, e telas grandes imprimiam `1.284.930` cru dentro de um cartão estreito.
 */

/**
 * Percentual a partir de FRAÇÃO (0–1). `0.523` → `"52%"`.
 *
 * Use quando o backend devolve razão/proporção (`attainmentRatio`, `confidence`, `score` de
 * similaridade). Se o valor já vier em pontos percentuais, use `formatPercentFromPoints` —
 * trocar as duas dá um resultado 100× errado que passa despercebido em revisão.
 */
export function formatPercentFromRatio(
  value: number | null | undefined,
  fractionDigits = 0,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return formatPercentFromPoints(value * 100, fractionDigits);
}

/** Percentual a partir de PONTOS PERCENTUAIS (0–100). `52.4` → `"52%"`. */
export function formatPercentFromPoints(
  value: number | null | undefined,
  fractionDigits = 0,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toLocaleString("pt-BR", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}%`;
}

/**
 * Contagem inteira com separador de milhar. `1284930` → `"1.284.930"`.
 * Para onde o número precisa ser lido exato (total de registros, linhas afetadas).
 */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
}

/**
 * Número abreviado para caber em cartão estreito. `1284930` → `"1,3 mi"`, `5400` → `"5,4 mil"`.
 *
 * Mesma política de corte de `formatCurrencyBRL` (abrevia a partir de mil), com o espaço antes
 * do sufixo que a moeda não tem — ali `"R$ 540mil"` já é o formato consolidado de 6 telas e
 * mudá-lo seria uma mudança visível fora do escopo desta fase.
 */
export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  }
  return formatCount(value);
}

/**
 * **Variação, nas duas unidades** — doc 21 Fase 2. Vieram de `pages/today/format.ts`, onde
 * moravam desde que só o Meu Dia mostrava variação; Empresas, Contatos, Pipeline e Consumo de
 * IA passam a mostrar também, e um formatador de faixa de KPI numa pasta de tela é como as sete
 * implementações de percentual descritas no topo deste arquivo começaram.
 *
 * O par repete a disciplina de `formatPercentFromRatio`/`formatPercentFromPoints`: a UNIDADE
 * está no nome. `deltaPct` é variação relativa; `deltaPts` é diferença em pontos percentuais,
 * para indicador que já é percentual. Trocar as duas produz um número plausível e errado.
 *
 * O triângulo carrega o sinal, então o número sai sempre em módulo — "▼ -12%" leria como uma
 * queda negativa, ou seja, uma alta.
 *
 * E **zero não leva triângulo**. `deltaPct >= 0` mandava o 0 para o ramo da alta, e a faixa
 * saía com "▲ 0%": uma seta para cima ao lado de um número que não subiu. O triângulo existe
 * para dizer a direção, e não há direção nenhuma quando o valor ficou parado — que é uma
 * informação real, diferente de "não medido" (esse não chega a ser formatado: o cartão fica sem
 * a linha de variação).
 */
export function formatDeltaPct(deltaPct: number): string {
  if (deltaPct === 0) return "0%";
  return deltaPct > 0 ? `▲ ${deltaPct}%` : `▼ ${Math.abs(deltaPct)}%`;
}

/** Variação em PONTOS PERCENTUAIS. `5` → `"▲ 5 pts"`, `0` → `"0 pts"`. Ver `formatDeltaPct`. */
export function formatDeltaPts(deltaPts: number): string {
  if (deltaPts === 0) return "0 pts";
  return deltaPts > 0 ? `▲ ${deltaPts} pts` : `▼ ${Math.abs(deltaPts)} pts`;
}

export interface FormattedScore {
  /** O número, já arredondado e localizado. */
  value: string;
  /** A escala, pronta para a tipografia de rótulo do `KpiCard`: `"de 100"`. */
  scale: string;
}

/**
 * Score com escala explícita — o achado literal do inventário ("48, 52, 58 sem dizer 48 de
 * quanto").
 *
 * Devolve valor e escala SEPARADOS de propósito: `KpiCard` renderiza a escala na tipografia de
 * rótulo ao lado do número, e juntar as duas numa string só forçaria a escala à mesma escala
 * tipográfica do valor — que é o oposto do que se quer.
 */
export function formatScore(value: number | null | undefined, max = 100): FormattedScore {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { value: "—", scale: "" };
  }
  return {
    value: value.toLocaleString("pt-BR", { maximumFractionDigits: 0 }),
    scale: `de ${formatCount(max)}`,
  };
}

/** Score numa string só, para célula de tabela e texto corrido. `48` → `"48 de 100"`. */
export function formatScoreInline(value: number | null | undefined, max = 100): string {
  const score = formatScore(value, max);
  if (!score.scale) return score.value;
  return `${score.value} ${score.scale}`;
}

/** Megabytes para gigabytes, uma casa decimal, separador pt-BR. `1289` MB -> `"1,3"`. */
export function formatGb(megabytes: number): string {
  return (megabytes / 1024).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/**
 * Tamanho de arquivo. Estava duplicado literalmente em `DocumentsPanel.tsx:35` e
 * `communications-shared.tsx:22` — mesmas três linhas, mesmos limiares.
 */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${formatDecimalBR(bytes / 1024, 1)} KB`;
  return `${formatDecimalBR(bytes / (1024 * 1024), 1)} MB`;
}

/**
 * Decimal com casas FIXAS em pt-BR ("1,5", não "1.5"). Substitui `toFixed` em texto que o
 * usuário lê (tamanho de arquivo, percentual): `toFixed` sempre escreve ponto decimal.
 */
export function formatDecimalBR(value: number, casas: number): string {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
}
