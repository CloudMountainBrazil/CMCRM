import type { CSSProperties, HTMLAttributes } from "react";

export interface ShineBorderProps extends HTMLAttributes<HTMLDivElement> {
  /** Largura da borda em pixels. @default 1 */
  borderWidth?: number;
  /** Duração da animação em segundos. @default 14 */
  duration?: number;
  /** Cor da borda — uma cor ou um array de cores. @default "var(--accent)" */
  shineColor?: string | string[];
}

/*
 * Porta do `ShineBorder` do pacote `design-system` (Fase 5 do refactor de interface, doc
 * VOCABULARIO-DE-CLASSES.md — tirando a casca do AppBar do pacote, único consumidor real).
 * Adaptado originalmente do `ShineBorder` do magicui.design (registry oficial,
 * `https://magicui.design/r/shine-border.json` — @keyframes confirmado ali, não presente no
 * .tsx colado pelo proprietário do produto). Efeito de gradiente radial mascarado
 * (`mask`/`WebkitMask` com `maskComposite: exclude`) que desenha só o anel da borda, não o
 * card inteiro — confirmado por screenshot real da página do componente (glow migrando de
 * posição ao longo do tempo, mesmo mecanismo do código). `"use client"` removido (resíduo de
 * Next.js). `cn` do shadcn trocado por concatenação simples — único consumidor, único
 * className, sem instalar `cx` (o app não tem). `motion-safe:` do Tailwind trocado por nada —
 * a regra global `@media (prefers-reduced-motion: reduce)` de `styles.css` já neutraliza
 * qualquer `animation-duration` do app inteiro, cobre este componente sem precisar de
 * tratamento próprio. Default de `shineColor` trocado do preto literal do pacote (cor fixa,
 * proibida nesta casa) para `var(--accent)` — o único consumidor (o botão do copiloto no
 * AppBar) já passava esse token explicitamente, nenhum consumidor usava o preto do pacote. O
 * branco em hexadecimal do truque de máscara trocado pela palavra-chave `white`: não é cor
 * visível (só preenche o canal alfa da máscara para o `exclude` recortar o anel), então não é
 * o token de superfície que a regra de cor-por-token protege, mas evita o literal hex. A
 * classe `ds-shine` (animação) continua vindo de `packages/design-system/src/styles.css` — o
 * CSS do pacote só sai na Fase 4.
 */
export function ShineBorder({
  borderWidth = 1,
  duration = 14,
  shineColor = "var(--accent)",
  className = "",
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
          mask: "linear-gradient(white 0 0) content-box, linear-gradient(white 0 0)",
          WebkitMask: "linear-gradient(white 0 0) content-box, linear-gradient(white 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
          padding: "var(--border-width)",
          ...style,
        } as CSSProperties
      }
      className={`ds-shine pointer-events-none absolute inset-0 size-full rounded-[inherit] ${className}`}
      {...props}
    />
  );
}
