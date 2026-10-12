import {
  useMemo,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type MouseEventHandler,
  type ReactNode,
} from "react";

/*
 * Movido do `design-system` para dentro do app (Fase 3 do refactor de interface, decisão do
 * dono 10/10/2026): `PresalesPanel.tsx` é o único consumidor e o pacote está sendo aposentado
 * tela a tela (mesma técnica de `CalendarPage.tsx`/`EventManager.tsx`, 10/10). Mudança de
 * lugar, não redesenho — props e comportamento idênticos ao que o histórico abaixo documenta;
 * só o `cx` perde a dependência de `tailwind-merge` (ausente em `apps/web`, ver comentário dele
 * mais abaixo) e volta a ser um join simples.
 *
 * Adaptado de `timeline-rail` (21st.dev, @nayan_radadiya6) — código-fonte real arquivado em
 * `docs/reference/21stdev-sources/timeline-rail.md`. Fase 14 do plano `fleet-manager:docs/cdc/
 * 16-integracao-cmcrm-presales.md`: a barra de fase da aba PreSales da oportunidade (F12) tinha
 * ignorado a orientação do dono de usar este catálogo — era só uma fileira de `Badge` em
 * `flex-wrap`, sem trilho visual e sem posição relativa entre etapas.
 *
 * Divergências reais da adaptação:
 *  - `cn` (shadcn/`@/lib/utils`) trocado por `cx` local (ver comentário logo abaixo) — nenhuma
 *    dependência nova: o componente original já era React puro.
 *  - `` `pt-${Math.max(captionOffset / 4, 4)}` `` (classe Tailwind interpolada em runtime) virou
 *    `style={{ paddingTop: ... }}` inline. O Tailwind v4 deste projeto é CSS-first
 *    (`packages/design-system/src/styles.css`, `@theme`) e só gera utilitário para classe que
 *    aparece como literal estático em algum arquivo-fonte; uma classe montada por template
 *    string nunca é vista pelo scanner e o utilitário correspondente não existe no CSS final —
 *    mesmo defeito já documentado para o `Field` do design-system (memória
 *    `feedback_tailwind_v4_classe_estatica_ausente_do_css`). O componente já usava `style={{}}`
 *    inline para `marginTop`/`transform` na linha ao lado; esta troca segue o mesmo padrão.
 *  - Cores `zinc-*`/`dark:` trocadas pelos tokens semânticos do CMCRM (`--color-*` em
 *    `packages/design-system/src/tokens.css`/`styles.css`). Este design system não usa a
 *    variante `dark:` do Tailwind — o tema escuro troca sozinho porque os tokens são variáveis
 *    CSS redefinidas por `@media (prefers-color-scheme)`/`[data-theme]` (ver `tokens.css`); uma
 *    classe `dark:bg-zinc-700` aqui simplesmente nunca ativaria nesse mecanismo.
 *  - O trilho ativo (`emphasizeActiveTrail`) vinha com a cor hardcoded
 *    (`bg-zinc-900 dark:bg-zinc-100`) sem nenhuma prop equivalente a `dotActiveClass` para
 *    configurá-la — inconsistência do componente original. Adicionamos `activeLineColorClass`
 *    (padrão `bg-accent`, a cor de "ativo" já usada em `Tabs`/outras telas do produto) para que o
 *    trilho preenchido acompanhe o resto do design system sem precisar editar o componente de
 *    novo.
 *  - `AnchorOrButton` (união que força escolher entre `href` e `onClick`) virou `href`/`onClick`
 *    genuinamente opcionais, os dois: o uso real desta Fase 14 (`FaseBar` em
 *    `PresalesPanel.tsx`) é 100% decorativo — os marcos da demanda não navegam para lugar
 *    nenhum — e o componente original ainda assim obrigava renderizar um `<button>` focável sem
 *    nenhuma ação, um tab-stop que não faz nada (falha de acessibilidade real, não só
 *    cosmética). Quando nem `href` nem `onClick` são passados, o item vira um `<span>` decorativo
 *    (não focável, sem `role` interativo) em vez de um botão vazio; `href`/`onClick` continuam
 *    funcionando normalmente para um uso futuro que precise de navegação real.
 */

/**
 * `cx` local — o `design-system` resolve conflito de classe Tailwind com `tailwind-merge`
 * (ver `utils/cx.ts` dele), mas essa dependência não é de `apps/web` e instalar uma lib nova
 * no app não é decisão desta mudança de lugar. Join simples (mesma técnica que o próprio
 * `cx.ts` documenta ter usado antes do `tailwind-merge` entrar): nenhuma das chamadas abaixo
 * concatena duas classes que conflitem na mesma propriedade CSS.
 */
function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export interface TimelineItem {
  /** Rótulo pequeno acima do marcador (rotacionado por `labelAngle`). */
  label?: string;
  /** Legenda abaixo do marcador (horizontal). */
  caption?: string;
  /** Marca a etapa como já percorrida — acende o marcador e estende o trilho ativo até ela. */
  active?: boolean;
  /** Presente = o marcador vira link. Ausente (com ou sem `onClick`) = marcador decorativo. */
  href?: string;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  anchorProps?: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "className" | "style">;
  buttonProps?: Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    "onClick" | "className" | "style" | "type"
  >;
}

export interface TimelineRailProps {
  /** Itens da esquerda para a direita. */
  items: TimelineItem[];
  /** Densidade (tamanho do marcador + deslocamentos verticais). */
  size?: "sm" | "md";
  /** Estende visualmente o trilho até o último item `active`. */
  emphasizeActiveTrail?: boolean;
  /** Ângulo do rótulo de cima (graus). 0 = texto reto. */
  labelAngle?: number;
  /** Espaçamento entre marcadores (classe Tailwind de `gap`). */
  gapClassName?: string;
  /** Personalização visual. */
  lineColorClass?: string;
  lineThickness?: number;
  activeLineColorClass?: string;
  dotClass?: string;
  dotActiveClass?: string;
  /** Encaixes para controle preciso. */
  className?: string;
  railClassName?: string;
  itemClassName?: string;
  labelClassName?: string;
  captionClassName?: string;
  /** Renderizadores opcionais para controlar o conteúdo por completo. */
  renderLabel?: (item: TimelineItem, index: number) => ReactNode;
  renderCaption?: (item: TimelineItem, index: number) => ReactNode;
}

/** Puramente visual: nenhuma busca de dado ou estado guardado aqui. */
export function TimelineRail({
  items,
  size = "md",
  emphasizeActiveTrail = true,
  labelAngle = 45,
  gapClassName = "gap-14",
  lineColorClass = "bg-border",
  lineThickness = 4,
  activeLineColorClass = "bg-accent",
  dotClass = "bg-neutral-300",
  dotActiveClass = "bg-accent",
  className,
  railClassName,
  itemClassName,
  labelClassName,
  captionClassName,
  renderLabel,
  renderCaption,
}: TimelineRailProps) {
  const lastActive = useMemo(() => {
    let idx = -1;
    items.forEach((it, i) => {
      if (it.active) idx = i;
    });
    return idx;
  }, [items]);

  const dotSize = size === "sm" ? 14 : 18;
  const topOffset = size === "sm" ? -22 : -26;
  const captionOffset = size === "sm" ? 18 : 22;

  return (
    <section aria-label="Linha do tempo" className={cx("relative w-full", className)}>
      <div
        aria-hidden
        className={cx("absolute left-0 right-0", railClassName)}
        style={{
          top: 0,
          height: lineThickness,
          transform: `translateY(${captionOffset * -1}px)`,
        }}
      >
        <div className={cx("h-full rounded-full", lineColorClass)} />
        {emphasizeActiveTrail && lastActive >= 0 ? (
          <div
            className={cx("absolute left-0 top-0 h-full rounded-full", activeLineColorClass)}
            style={{
              width: `${items.length > 1 ? (lastActive / (items.length - 1)) * 100 : 0}%`,
            }}
          />
        ) : null}
      </div>
      <ol
        className={cx("relative flex items-center", gapClassName)}
        style={{ marginTop: captionOffset, paddingTop: Math.max(captionOffset / 4, 4) }}
        role="list"
      >
        {items.map((item, i) => {
          const isActive = !!item.active;
          const dotClassName = cx(
            "relative rounded-full ring-2 ring-surface transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
            isActive ? dotActiveClass : dotClass,
          );
          const label = item.label ?? item.caption ?? `Etapa ${i + 1}`;
          // Item interativo já expõe `label` via `aria-label`/`title` do próprio marcador — o
          // texto visual (label/caption) vira redundante para leitor de tela e some com
          // `aria-hidden`. Item decorativo (sem `href`/`onClick`, o caso da Fase 14: marcos que
          // não navegam para lugar nenhum) não tem outro jeito de anunciar a etapa — o texto
          // precisa ficar acessível, não escondido.
          const conveysOwnLabel = Boolean(item.href || item.onClick);

          return (
            <li key={i} className={cx("relative flex flex-col items-center", itemClassName)}>
              {item.label ? (
                <span
                  className={cx(
                    "absolute left-1/2 -top-3 whitespace-nowrap select-none text-[11px] text-text-muted",
                    labelClassName,
                  )}
                  style={{
                    // As três traduções compõem (translação pura comuta): -50% centraliza no
                    // marcador, -100% ancora a base do texto no ponto (o texto cresce para cima),
                    // `topOffset` é o respiro adicional entre o texto e o marcador.
                    transform: `translateX(-50%) translateY(-100%) translateY(${topOffset}px) rotate(${-Math.abs(labelAngle)}deg)`,
                    transformOrigin: "bottom center",
                  }}
                  aria-hidden={conveysOwnLabel || undefined}
                >
                  {renderLabel ? renderLabel(item, i) : item.label}
                </span>
              ) : null}
              {item.href ? (
                <a
                  {...item.anchorProps}
                  href={item.href}
                  className={dotClassName}
                  style={{ width: dotSize, height: dotSize }}
                  aria-current={isActive ? "step" : undefined}
                  aria-label={label}
                  title={label}
                />
              ) : item.onClick ? (
                <button
                  {...item.buttonProps}
                  type="button"
                  onClick={item.onClick}
                  className={dotClassName}
                  style={{ width: dotSize, height: dotSize }}
                  aria-current={isActive ? "step" : undefined}
                  aria-label={label}
                  title={label}
                />
              ) : (
                <span
                  className={dotClassName}
                  style={{ width: dotSize, height: dotSize }}
                  aria-hidden
                  title={label}
                />
              )}
              {item.caption ? (
                <span
                  className={cx(
                    // Achado real ao portar (não estava no componente colado): sem centralizar
                    // sob o marcador e sem largura máxima, uma legenda mais longa que o espaço
                    // entre marcadores (comum em português — "Análise técnica iniciada" não é
                    // "Week 1") vazava sobre o item vizinho em vez de quebrar linha.
                    "absolute left-1/2 top-0 w-24 select-none text-center text-xs leading-tight text-text-soft",
                    captionClassName,
                  )}
                  style={{ transform: `translateX(-50%) translateY(${captionOffset}px)` }}
                  aria-hidden={conveysOwnLabel || undefined}
                >
                  {renderCaption ? renderCaption(item, i) : item.caption}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
