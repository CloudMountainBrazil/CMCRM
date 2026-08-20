import type { ReactNode } from "react";
import { cx } from "../../utils/cx";
import { CARD_PADDING, CARD_SURFACE, type Density } from "../../foundations/layout";
import { Sparkline } from "../Sparkline/Sparkline";

/**
 * **Faixa de KPI com anatomia única e obrigatória** — Fase 0 do doc 19 (Reinventário),
 * entregável 3.
 *
 * O defeito que originou este componente é visível no Meu Dia: dos quatro indicadores da faixa,
 * o quarto ("Cobertura de stakeholders") **inverte rótulo e valor** em relação aos outros três,
 * porque cada um foi montado com classes soltas na própria tela. O mesmo inventário achou
 * scores exibidos como `48`, `52`, `58` — sem dizer 48 **de quanto**.
 *
 * `KpiCard` resolve os dois de uma vez, e resolve por construção, não por convenção:
 *
 * 1. **A ordem não é configurável.** Rótulo → valor → variação → legenda, sempre. O componente
 *    não aceita `children`; um cartão de KPI que aceita conteúdo livre volta a ser quatro
 *    anatomias diferentes na mesma faixa.
 * 2. **`scale` é a escala explícita do valor** (`"de 100"`, `"de 5"`, `"do alvo"`). Renderiza
 *    colada ao número, na escala de rótulo. Para qualquer valor que seja um score, `scale` é
 *    obrigatório na prática: sem ele o número não significa nada — foi exatamente o achado.
 * 3. **`delta` carrega direção semântica, não sinal aritmético.** `trend` diz se a variação é
 *    boa ou ruim *para este indicador*; num indicador em que menor é melhor (tempo de resposta,
 *    dias sem contato) uma queda é `positivo`. Derivar a cor do sinal do número inverteria a
 *    leitura nesses casos.
 *
 * `KpiRow` é a faixa: colunas de largura igual, com a mesma altura, e quebra por largura real.
 * Cartões de KPI fora de uma `KpiRow` são permitidos (uma ficha pode ter um só), mas dentro de
 * uma faixa **todos** passam por aqui — é o que garante a altura e o alinhamento comuns.
 */

export interface KpiCardProps {
  /** Nome do indicador. Sempre a primeira linha, sempre na escala de rótulo. */
  label: string;
  /** Valor já formatado (use os formatadores de `shared/` do app — nunca formate aqui). */
  value: string;
  /**
   * Escala do valor, quando ele não se explica sozinho: `"de 100"`, `"de 5"`, `"do alvo"`.
   * Obrigatório na prática para score — ver o comentário do módulo.
   */
  scale?: string;
  /**
   * Variação. `trend` é a leitura de negócio (bom/ruim), não o sinal do número: num indicador
   * em que menor é melhor, uma queda é `positivo`.
   */
  delta?: { text: string; trend: "positivo" | "negativo" | "neutro" };
  /** Uma linha de contexto sob o valor (base de comparação, período, denominador). */
  caption?: string;
  /** Série histórica curta, quando houver. Nunca substitui o valor. */
  sparklinePoints?: number[];
  density?: Density;
  className?: string;
}

const deltaTrendClasses: Record<"positivo" | "negativo" | "neutro", string> = {
  positivo: "text-success",
  negativo: "text-danger",
  neutro: "text-text-muted",
};

export function KpiCard({
  label,
  value,
  scale,
  delta,
  caption,
  sparklinePoints,
  density = "compacta",
  className,
}: KpiCardProps) {
  return (
    <div
      className={cx(CARD_SURFACE, "flex flex-col gap-1", CARD_PADDING[density], className)}
      data-slot="kpi-card"
    >
      <span className="font-sans text-[10.5px] font-medium text-text-muted">{label}</span>
      {/*
        A variação fica COLADA ao valor, não empurrada para a borda oposta do cartão. A
        primeira versão usava `justify-between` (herdado de `StatTile`, desenhado para um
        ladrilho estreito); numa faixa de quatro colunas de ~290px isso abre um vão de quase
        200px entre o número e a variação que o qualifica, e o olho deixa de ligar os dois.
        Visto na captura de 1440px da tela piloto de Tarefas.
      */}
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-sans text-lg font-semibold text-text tabular-nums">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-[11px] font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span
            className={cx("font-sans text-[10.5px] font-semibold", deltaTrendClasses[delta.trend])}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {caption ? <span className="font-sans text-[10px] text-text-muted">{caption}</span> : null}
      {sparklinePoints ? <Sparkline points={sparklinePoints} className="mt-0.5" /> : null}
    </div>
  );
}

export interface KpiRowProps {
  /**
   * Número de colunas na largura cheia. Abaixo disso a faixa quebra sozinha — as classes são
   * literais porque o scanner do Tailwind lê o texto deste arquivo, então uma classe montada
   * por template não geraria CSS nenhum.
   *
   * **Em telefone são DUAS colunas, não uma** (Fase 7 do doc 19). A faixa de quatro cartões
   * empilhados era a maior causa isolada do transbordo vertical em 360px que o §5.6.10 item 3
   * mediu e deixou declarado para esta fase: quatro cartões de ~76px de altura mais os vãos
   * somam ~330px antes de a primeira linha da lista aparecer. Com duas colunas isso cai pela
   * metade sem esconder indicador nenhum, que é o que um acordeão ou um carrossel fariam.
   */
  columns?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
}

const columnClasses: Record<2 | 3 | 4, string> = {
  2: "grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
};

export function KpiRow({ columns = 4, children, className }: KpiRowProps) {
  return (
    <div className={cx("grid gap-2.5", columnClasses[columns], className)} data-slot="kpi-row">
      {children}
    </div>
  );
}
