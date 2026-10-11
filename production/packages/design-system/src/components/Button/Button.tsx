import type { ButtonHTMLAttributes } from "react";
import { Slot } from "radix-ui";
import { cx } from "../../utils/cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /**
   * Empresta a aparência do botão ao filho em vez de renderizar um `<button>` (doc 19 Fase 7).
   *
   * Existe por um defeito medido: um destino de navegação com cara de botão estava escrito
   * como `<Link><Button/></Link>` — conteúdo interativo dentro de âncora. São DOIS controles
   * na árvore, e o alvo de toque que o axe mede é o da âncora, que ali tinha 2,5px de altura
   * (`target-size`, serious). Com `asChild`, o `<a>` é o botão: um controle, um alvo, um foco.
   */
  asChild?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-accent text-accent-contrast hover:bg-accent-hover",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

export function Button({
  variant = "primary",
  className,
  type = "button",
  asChild = false,
  ...props
}: ButtonProps) {
  const Componente = asChild ? Slot.Root : "button";
  return (
    <Componente
      type={asChild ? undefined : type}
      className={cx(
        "inline-flex h-[34px] items-center gap-1.5 rounded-ds border px-3.5 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
