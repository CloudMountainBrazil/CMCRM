import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

/**
 * **Cabeçalho de página** — Fase 0 do doc 19 (Reinventário), entregável 3.
 *
 * O inventário achou **18 cabeçalhos montados à mão** em `apps/web`, todos repetindo
 * `<div className="flex flex-wrap items-start justify-between gap-4">` + `<h1 className="text-xl
 * font-semibold text-text">` + um parágrafo de subtítulo com sua própria escala. Como cada tela
 * escolhia a sua, o mesmo papel aparecia em `text-[13px]`, `text-sm` e `text-xs` conforme a
 * página, e algumas telas empilhavam a ação abaixo do título enquanto outras a alinhavam à
 * direita.
 *
 * **Anatomia única.** A ordem é fixa e não é configurável: opcionalmente `eyebrow` (contexto de
 * navegação, ex. o nome da empresa numa ficha), depois o `title` — sempre o `h1` da rota, sempre
 * na mesma escala —, depois o `subtitle` (uma linha de contexto: contagem, estado, período), e
 * as `actions` alinhadas ao topo à direita. Não aceita `children`: um cabeçalho que aceita
 * conteúdo livre volta a ser 18 cabeçalhos diferentes.
 *
 * `title` é `string` de propósito, não `ReactNode` — um `h1` com marcação dentro é o começo da
 * divergência de escala que este componente existe para acabar.
 */
export interface PageHeaderProps {
  /** Título da rota. Vira o único `h1` da página. */
  title: string;
  /**
   * Uma linha de contexto sob o título: contagem de registros, estado de carregamento, período
   * filtrado. Aceita nó para permitir um `<Badge>` inline, nunca um parágrafo inteiro.
   */
  subtitle?: ReactNode;
  /** Contexto acima do título (ex. "Empresa" numa ficha, trilha de navegação). */
  eyebrow?: ReactNode;
  /** Ações primárias da rota, alinhadas ao topo à direita. */
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, subtitle, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <header className={cx("flex flex-wrap items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow ? (
          <div className="font-sans text-[11px] font-medium tracking-wide text-text-muted uppercase">
            {eyebrow}
          </div>
        ) : null}
        <h1 className="text-xl font-semibold text-text">{title}</h1>
        {subtitle ? (
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
