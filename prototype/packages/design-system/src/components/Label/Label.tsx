import type { LabelHTMLAttributes } from "react";
import { cx } from "../../utils/cx";

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {}

/*
 * Extraído do label inline já usado por `Field.tsx` (mesma classe exata,
 * `font-sans text-xs font-medium text-text-soft`) — `Field` continua com o
 * seu próprio label embutido (não foi alterado), este componente existe
 * para os casos que precisam de um `<label>` avulso, associado por
 * `htmlFor` sem o layout de coluna que `Field` impõe (Fase 11 do plano de
 * fidelidade de interface, componente `EventManager`).
 */
export function Label({ className, ...props }: LabelProps) {
  return <label className={cx("font-sans text-xs font-medium text-text-soft", className)} {...props} />;
}
