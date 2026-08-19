import type { ReactNode } from "react";
import { cx } from "../../utils/cx";
import { CARD_PADDING, CARD_SURFACE, type Density } from "../../foundations/layout";

/**
 * **Cartão de bloco** — Fase 0 do doc 19 (Reinventário), entregável 3.
 *
 * A superfície `rounded-ds border border-border bg-surface` aparecia **116 vezes** em
 * `apps/web` com **23 paddings diferentes**. `SectionCard` é o único lugar onde essa
 * combinação é escolhida a partir daqui; a densidade sai de `foundations/layout.ts`.
 *
 * **Por que o título do cartão não é escala de seção.** `title` renderiza em 13px semibold,
 * não na escala do `h1` da página. Um rótulo de bloco na escala de seção compete com o título
 * da rota e, dentro de um cartão de KPI, faz o rótulo vencer o número — que é justamente o
 * defeito visto no Meu Dia, onde "Cobertura de stakeholders" tem mais peso visual que o valor
 * que ele nomeia. O nível semântico é configurável (`headingLevel`) para que a página possa
 * manter a hierarquia correta de leitores de tela **sem** mudar a escala visual: as duas
 * coisas são independentes e confundi-las foi o que produziu o problema.
 *
 * `footer` existe para a ação secundária do bloco ("Ver todas", "Exportar") — separada por uma
 * borda, nunca solta no fim do conteúdo.
 */
export interface SectionCardProps {
  /** Rótulo do bloco. Escala de rótulo (13px), nunca a escala do `h1` da rota. */
  title?: string;
  /** Uma linha explicando o bloco, sob o título. */
  description?: string;
  /** Ações do bloco, alinhadas à direita do título. */
  actions?: ReactNode;
  /** Ação secundária, separada por borda no rodapé do cartão. */
  footer?: ReactNode;
  /** `confortavel` (padrão) para conteúdo de leitura; `compacta` para painel denso. */
  density?: Density;
  /**
   * Nível semântico do título (`h2` por padrão). Muda só a tag, nunca a escala visual — ver o
   * comentário acima.
   */
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
  /** Classes do corpo, para o caso em que o conteúdo precisa de layout próprio (grid, tabela). */
  bodyClassName?: string;
}

export function SectionCard({
  title,
  description,
  actions,
  footer,
  density = "confortavel",
  headingLevel = 2,
  children,
  className,
  bodyClassName,
}: SectionCardProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const padding = CARD_PADDING[density];
  const hasHead = Boolean(title || description || actions);

  return (
    <section className={cx(CARD_SURFACE, "flex flex-col", className)}>
      {hasHead ? (
        <div className={cx("flex flex-wrap items-start justify-between gap-3", padding, "pb-0")}>
          <div className="min-w-0">
            {title ? (
              <Heading className="font-sans text-[13px] font-semibold text-text">{title}</Heading>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans text-[12px] text-text-soft">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}

      <div className={cx(padding, hasHead && "pt-2.5", bodyClassName)}>{children}</div>

      {footer ? (
        <div className={cx("border-t border-border", padding, "py-2.5")}>{footer}</div>
      ) : null}
    </section>
  );
}
