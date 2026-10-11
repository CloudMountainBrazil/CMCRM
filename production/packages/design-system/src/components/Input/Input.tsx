import type { InputHTMLAttributes } from "react";
import { cx } from "../../utils/cx";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={cx(
        "h-8 rounded-ds border bg-surface px-2.5 font-sans text-xs text-text",
        /*
         * doc 19 Fase 7: aqui havia `focus:outline-none` SEM substituto, e ele apagava o anel
         * que `:focus-visible` desenha em `styles.css` — `.focus\:outline-none:focus` tem
         * especificidade maior que `:focus-visible` sozinho. Quem chegava por Tab ao campo de
         * busca das listas não via foco nenhum; medido em 17 rotas, nas quatro larguras.
         *
         * Não é preciso repor nada no lugar: o global já desenha o anel, e `:focus-visible`
         * não dispara em clique de ponteiro sobre botão — que era o único motivo de existir o
         * `outline-none`. Em campo de texto ele dispara também no clique, e isso é a regra do
         * padrão, não um efeito colateral: quem está digitando precisa ver onde digita.
         */
        "focus:border-accent",
        error ? "border-danger" : "border-border-strong",
        className,
      )}
      {...props}
    />
  );
}
