# Shine Border (magicui.design)

**URL:** https://magicui.design/docs/components/shine-border

**Colado pelo usuário em:** 09/08/2026 (sessão atual, plano `CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`, Fase 11++)

**Aviso:** conteúdo colado literal pelo usuário, não reconstruído/resumido. Preservar tal qual ao reutilizar como referência.

**Achado real:** o `.tsx` colado NÃO inclui o `@keyframes shine` (vive só no `tailwind.config`/CSS global do magicui.design, fora do componente em si) — confirmado consultando o registry oficial (`https://magicui.design/r/shine-border.json`), não reconstruído de memória: `0% { background-position: 0% 0% } 50% { background-position: 100% 100% } 100% { background-position: 0% 0% }`, `animation: shine var(--duration) infinite linear`.

**Mecânica confirmada por screenshot real** (Playwright contra a página do componente, sem bloqueio — diferente do Uiverse.io): gradiente radial mascarado (`mask`/`WebkitMask` com `maskComposite: exclude`) desenha só o anel da borda, não o card inteiro; o glow migra de posição ao longo do ciclo de animação (confirmado comparando screenshots em t=0s, t=3s, t=7s).

**Cores "colorful" reais** (exemplo do próprio magicui.design, não inventadas): `["#A07CFE", "#FE8FB5", "#FFBE7B"]`.

## Componente

```tsx
"use client"

import * as React from "react"

interface ShineBorderProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Width of the border in pixels
   * @default 1
   */
  borderWidth?: number
  /**
   * Duration of the animation in seconds
   * @default 14
   */
  duration?: number
  /**
   * Color of the border, can be a single color or an array of colors
   * @default "#000000"
   */
  shineColor?: string | string[]
}

/**
 * Shine Border
 *
 * An animated background border effect component with configurable properties.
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
          mask: `linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)`,
          WebkitMask: `linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)`,
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
          padding: "var(--border-width)",
          ...style,
        } as React.CSSProperties
      }
      className={cn(
        "motion-safe:animate-shine pointer-events-none absolute inset-0 size-full rounded-[inherit] will-change-[background-position]",
        className
      )}
      {...props}
    />
  )
}
```
