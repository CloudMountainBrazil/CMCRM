import type { TextareaHTMLAttributes } from "react";
import { cx } from "../../utils/cx";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

/*
 * Equivalente multi-linha de `Input.tsx` (mesma borda/foco/erro, mesma
 * paleta) — sem altura fixa (`Input` usa `h-8`; aqui a altura é dada por
 * `rows`, resize vertical padrão do navegador). Genuinamente novo no
 * pacote (Fase 11 do plano de fidelidade de interface, componente
 * `EventManager` — descrição do evento).
 */
export function Textarea({ error, className, rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      className={cx(
        "rounded-ds border bg-surface px-2.5 py-2 font-sans text-xs text-text",
        "focus:border-accent focus:outline-none",
        error ? "border-danger" : "border-border",
        className,
      )}
      {...props}
    />
  );
}
