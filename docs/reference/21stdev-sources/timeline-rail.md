# Timeline Rail (21st.dev, @nayan_radadiya6)

**URL:** https://21st.dev/@nayan_radadiya6/components/timeline-rail/timeline-rail-variants-one

**Colado pelo usuário em:** 2026-08-28 (sessão atual, Fase 14 do plano `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o dono apontou que a barra de fase da aba PreSales, F12, tinha ignorado a orientação anterior de usar os componentes do catálogo, este incluído).

**Aviso:** conteúdo colado literal pelo usuário, não reconstruído/resumido. Preservar tal qual ao reutilizar como referência de adaptação.

**Achado real da adaptação** (não estava no texto colado, medido ao portar): a classe `` `pt-${Math.max(captionOffset / 4, 4)}` `` no `<ol>` é uma classe Tailwind interpolada em runtime — o Tailwind v4 (CSS-first, `@theme`, ver `packages/design-system/src/styles.css`) só gera utilitário para classe que aparece como literal estático em algum arquivo fonte; uma classe montada por template string nunca é vista pelo scanner e o utilitário correspondente simplesmente não existe no CSS final (mesmo defeito já documentado para o `Field` do design-system, memória `feedback_tailwind_v4_classe_estatica_ausente_do_css`). Na adaptação para `TimelineRailCmcrm` isso virou `style={{ paddingTop: ... }}` inline, mesmo padrão que o próprio componente já usa para `marginTop`/`transform` na linha ao lado.

## Componente

```tsx
'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

type AnchorOrButton =
  | ({
      href: string;
      onClick?: never;
    } & React.AnchorHTMLAttributes<HTMLAnchorElement>)
  | ({
      href?: undefined;
      onClick?: React.MouseEventHandler<HTMLButtonElement>;
    } & React.ButtonHTMLAttributes<HTMLButtonElement>);

export type TimelineItem = {
  /** Main small label shown near the dot (e.g., "headset") */
  label?: string;
  /** Secondary label shown under the rail (e.g., "1910") */
  caption?: string;
  /** Is this item emphasized (darker dot/rail before it) */
  active?: boolean;
} & AnchorOrButton;

export type TimelineRailProps = {
  /** Items in left→right order */
  items: TimelineItem[];
  /** Size density (dot size + vertical offsets) */
  size?: 'sm' | 'md';
  /** Visually emphasize the rail up to the last `active` item */
  emphasizeActiveTrail?: boolean;
  /** Angle for the top labels (deg). use 0 for straight text. */
  labelAngle?: number;
  /** Layout spacing between dots (Tailwind gap classes allowed). */
  gapClassName?: string;
  /** Visual customization */
  lineColorClass?: string;
  lineThickness?: number;
  dotClass?: string;
  dotActiveClass?: string;
  /** Slots for precise control */
  className?: string;
  railClassName?: string;
  itemClassName?: string;
  labelClassName?: string;
  captionClassName?: string;
  /** Optional renderers to fully control content */
  renderLabel?: (item: TimelineItem, index: number) => React.ReactNode;
  renderCaption?: (item: TimelineItem, index: number) => React.ReactNode;
};

/** SRP: purely visual timeline rail. No data fetching or state kept here. */
export default function TimelineRail({
  items,
  size = 'md',
  emphasizeActiveTrail = true,
  labelAngle = 45,
  gapClassName = 'gap-14',
  lineColorClass = 'bg-zinc-300 dark:bg-zinc-700',
  lineThickness = 6,
  dotClass = 'bg-zinc-400 dark:bg-zinc-600',
  dotActiveClass = 'bg-zinc-900 dark:bg-zinc-100',
  className,
  railClassName,
  itemClassName,
  labelClassName,
  captionClassName,
  renderLabel,
  renderCaption,
}: TimelineRailProps) {
  const lastActive = React.useMemo(() => {
    let idx = -1;
    items.forEach((it, i) => {
      if (it.active) idx = i;
    });
    return idx;
  }, [items]);

  const dotSize = size === 'sm' ? 14 : 18;
  const topOffset = size === 'sm' ? -22 : -26;
  const captionOffset = size === 'sm' ? 18 : 22;

  return (
    <section aria-label='timeline' className={cn('relative w-full', className)}>
      <div
        aria-hidden
        className={cn('absolute left-0 right-0', railClassName)}
        style={{
          top: 0,
          height: lineThickness,
          transform: `translateY(${captionOffset * -1}px)`,
        }}
      >
        <div className={cn('h-full rounded-full', lineColorClass)} />
        {emphasizeActiveTrail && lastActive >= 0 && (
          <div
            className='absolute left-0 top-0 h-full rounded-full bg-zinc-900 dark:bg-zinc-100'
            style={{
              width: `${items.length > 1 ? (lastActive / (items.length - 1)) * 100 : 0}%`,
            }}
          />
        )}
      </div>
      <ol
        className={cn(
          'relative flex items-center',
          gapClassName,
          `pt-${Math.max(captionOffset / 4, 4)}`
        )}
        style={{ marginTop: captionOffset }}
        role='list'
      >
        {items.map((item, i) => {
          const isActive = !!item.active;
          return (
            <li
              key={i}
              className={cn('relative flex flex-col items-center', itemClassName)}
            >
              {item.label && (
                <span
                  className={cn(
                    'absolute -top-3 -translate-y-full select-none text-[11px] text-zinc-500 dark:text-zinc-400',
                    labelClassName
                  )}
                  style={{
                    transform: `translateY(${topOffset}px) rotate(${-Math.abs(labelAngle)}deg)`,
                    transformOrigin: 'bottom center',
                  }}
                  aria-hidden
                >
                  {renderLabel ? renderLabel(item, i) : item.label}
                </span>
              )}
              {item.href ? (
                <a
                  href={item.href}
                  className={cn(
                    'relative rounded-full ring-2 ring-black/5 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
                    isActive ? dotActiveClass : dotClass
                  )}
                  style={{ width: dotSize, height: dotSize }}
                  aria-current={isActive ? 'step' : undefined}
                  aria-label={item.label ?? item.caption ?? `Step ${i + 1}`}
                  title={item.label ?? item.caption}
                />
              ) : (
                <button
                  type='button'
                  onClick={item.onClick}
                  className={cn(
                    'relative rounded-full ring-2 ring-black/5 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
                    isActive ? dotActiveClass : dotClass
                  )}
                  style={{ width: dotSize, height: dotSize }}
                  aria-current={isActive ? 'step' : undefined}
                  aria-label={item.label ?? item.caption ?? `Step ${i + 1}`}
                  title={item.label ?? item.caption}
                />
              )}
              {item.caption && (
                <span
                  className={cn(
                    'absolute select-none text-xs text-zinc-600 dark:text-zinc-300',
                    captionClassName
                  )}
                  style={{ transform: `translateY(${captionOffset}px)` }}
                  aria-hidden
                >
                  {renderCaption ? renderCaption(item, i) : item.caption}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
```

```tsx
// demo.tsx
'use client';
import { Rocket } from 'lucide-react';
import TimelineRail, { TimelineItem } from '@/components/ui/timeline-rail';

const steps: TimelineItem[] = [
  { label: 'Design', caption: 'Week 1', active: true, href: '#' },
  { label: 'Dev', caption: 'Week 2', active: true, href: '#' },
  { label: 'Test', caption: 'Week 3', href: '#' },
  { label: 'Launch', caption: 'Week 4', href: '#' },
];

export default function TrCustom() {
  return (
    <div className='max-w-4xl'>
      <TimelineRail
        items={steps}
        lineThickness={8}
        lineColorClass='bg-emerald-200 dark:bg-emerald-900/50'
        dotClass='bg-emerald-300 dark:bg-emerald-800'
        dotActiveClass='bg-emerald-600 dark:bg-emerald-400'
        renderLabel={(item, i) => (
          <span className='flex items-center gap-1'>
            {i === steps.length - 1 && <Rocket className='h-3 w-3' />}
            {item.label}
          </span>
        )}
        renderCaption={(item) => <time>{item.caption}</time>}
      />
    </div>
  );
}
```
