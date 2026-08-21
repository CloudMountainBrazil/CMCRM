/**
 * **Escala de espaçamento e densidade** — Fase 0 do doc 19 (Reinventário), entregável 3.
 *
 * O inventário mediu **116 ocorrências** de `rounded-ds border border-border bg-surface` em
 * `apps/web`, com **23 combinações diferentes** de padding para a mesma ideia de "cartão"
 * (`p-4`, `px-4 py-4`, `px-3.5 py-3`, `px-4 py-3.5`, `px-3 py-2.5`, `p-6`, `p-3.5`…), e 18
 * `h1` de página montados à mão. Não havia escala declarada em lugar nenhum: cada tela
 * escolhia o próprio número.
 *
 * Este arquivo é a escala. Ele não inventa valores novos — **canoniza os que já dominavam**
 * o código, para que a diferença entre duas telas passe a ser intencional em vez de
 * acidental:
 *
 * | Papel                         | Valor      | Origem                                        |
 * |-------------------------------|------------|-----------------------------------------------|
 * | Moldura da página             | `px-6 py-8`| já era o padrão de Tarefas, Pessoas e 14 telas |
 * | Entre blocos da página        | `gap-3.5`  | idem (14px)                                   |
 * | Dentro de um bloco            | `gap-2`    | maioria dos cartões (8px)                     |
 * | Cartão, densidade confortável | `px-4 py-3.5` | 2ª combinação mais usada, e a legível      |
 * | Cartão, densidade compacta    | `px-3 py-2.5` | a que `StatTile`/`MeterTile` já usavam     |
 *
 * **Densidade padrão é `confortavel`.** `compacta` existe para faixa de KPI e para painel com
 * muitos blocos na mesma dobra — nunca para conteúdo de leitura.
 *
 * Como isto é um pacote Tailwind v4, as constantes são **strings de classe literais** e não
 * podem ser montadas por concatenação: o scanner do Tailwind lê o texto do arquivo, então
 * `` `px-${n}` `` não geraria CSS nenhum.
 */

/** Densidade de um bloco. `confortavel` é o padrão de todo componente que aceita a prop. */
export type Density = "confortavel" | "compacta";

/**
 * Moldura padrão de uma página inteira (o `<div>` externo de uma rota).
 *
 * **Responsiva desde a Fase 7 do doc 19.** Era `px-6 py-8` fixo, e em 360px isso é 48px dos
 * 360 gastos em margem — 13% da largura da tela, com a barra de navegação já recolhida. O
 * valor de telefone/tablet (`px-4 py-6`) não é inventado aqui: é exatamente o que o
 * `AdminLayout` já usava, e o §5.6.5 registrou que ele NÃO foi trocado por `PAGE_FRAME` na
 * Fase 6 justamente para não apertar a Administração antes desta fase medir. Medido a partir
 * de `lg` (1024px) para cima, nada muda.
 */
export const PAGE_FRAME = "flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8";

/** Espaçamento vertical entre blocos irmãos de uma página. */
export const STACK_BLOCKS = "flex flex-col gap-3.5";

/** Espaçamento vertical entre elementos dentro de um mesmo bloco. */
export const STACK_INSIDE = "flex flex-col gap-2";

/** Padding interno de cartão, por densidade. Único lugar onde esses números são escolhidos. */
export const CARD_PADDING: Record<Density, string> = {
  confortavel: "px-4 py-3.5",
  compacta: "px-3 py-2.5",
};

/**
 * Superfície de cartão — a combinação que 116 lugares repetiam à mão, agora com um nome.
 * Não inclui padding: quem compõe escolhe a densidade via `CARD_PADDING`.
 */
export const CARD_SURFACE = "rounded-ds border border-border bg-surface";
