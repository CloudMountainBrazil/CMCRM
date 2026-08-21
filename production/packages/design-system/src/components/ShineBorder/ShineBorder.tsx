import type { CSSProperties, HTMLAttributes } from "react";
import { cx } from "../../utils/cx";

export interface ShineBorderProps extends HTMLAttributes<HTMLDivElement> {
  /** Largura da borda em pixels. @default 1 */
  borderWidth?: number;
  /** Duração da animação em segundos. @default 14 */
  duration?: number;
  /** Cor da borda — uma cor ou um array de cores. @default "#000000" */
  shineColor?: string | string[];
}

/*
 * Adaptado do `ShineBorder` do magicui.design (registry oficial,
 * `https://magicui.design/r/shine-border.json` — @keyframes confirmado ali,
 * não presente no .tsx colado pelo proprietário do produto). Efeito de
 * gradiente radial mascarado (`mask`/`WebkitMask` com `maskComposite:
 * exclude`) que desenha só o anel da borda, não o card inteiro — confirmado
 * por screenshot real da página do componente (glow migrando de posição ao
 * longo do tempo, mesmo mecanismo do código). Sem dependência nova
 * (`class-variance-authority`/`motion` já são reais no pacote desde a Fase
 * 8/9, mas este componente em si não usa nenhuma das duas). `"use client"`
 * removido (resíduo de Next.js). `cn` do shadcn trocado por `cx` do pacote.
 * `motion-safe:` do Tailwind trocado por nada — a regra global
 * `@media (prefers-reduced-motion: reduce)` de `styles.css` já neutraliza
 * qualquer `animation-duration` do pacote inteiro, cobre este componente
 * sem precisar de tratamento próprio.
 * Consumidor decide a cor (`shineColor`) — nas Oportunidades (Kanban), o
 * tom vem do `tone` real da etapa (`--success`/`--danger`/paleta multicor
 * `#A07CFE #FE8FB5 #FFBE7B`, os mesmos valores do exemplo "colorful" real
 * do magicui.design), nunca inventado aqui.
 */
export function ShineBorder({
  borderWidth = 1,
  duration = 14,
  shineColor = "#000000",
  className,
  style,
  ...props
}: ShineBorderProps) {
  return (
    <div
      style={
        {
          "--border-width": `${borderWidth}px`,
          "--duration": `${duration}s`,
          backgroundImage: `radial-gradient(transparent,transparent, ${
            Array.isArray(shineColor) ? shineColor.join(",") : shineColor
          },transparent,transparent)`,
          backgroundSize: "300% 300%",
          mask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
          padding: "var(--border-width)",
          ...style,
        } as CSSProperties
      }
      className={cx(
        "ds-shine pointer-events-none absolute inset-0 size-full rounded-[inherit]",
        className,
      )}
      {...props}
    />
  );
}
