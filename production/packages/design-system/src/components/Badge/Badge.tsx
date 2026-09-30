import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

export interface BadgeProps {
  variant: BadgeVariant;
  children: ReactNode;
  className?: string;
  /**
   * Descrição da faixa que a cor representa (ex.: "Risco — score abaixo de 40"). A cor sozinha
   * não é um sinal acessível; vira `title` no elemento, sem substituir o texto visível como
   * nome acessível (achado real: vistoria de UI, A-03, 29/09/2026).
   */
  title?: string;
}

const variantClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const dotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

export function Badge({ variant, children, className, title }: BadgeProps) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-semibold",
        variantClasses[variant],
        className,
      )}
    >
      <span className={cx("h-1.5 w-1.5 flex-shrink-0 rounded-full", dotClasses[variant])} />
      {children}
    </span>
  );
}

export type PriorityLevel = "alta" | "media" | "baixa";

export interface PriorityProps {
  level: PriorityLevel;
  className?: string;
}

const priorityLabel: Record<PriorityLevel, string> = {
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
};

const priorityMarkClasses: Record<PriorityLevel, string> = {
  alta: "bg-danger",
  media: "bg-warning",
  baixa: "bg-neutral-400",
};

const priorityTextClasses: Record<PriorityLevel, string> = {
  alta: "text-danger",
  media: "text-warning",
  baixa: "text-text-muted",
};

export function Priority({ level, className }: PriorityProps) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 font-sans text-xs font-semibold",
        priorityTextClasses[level],
        className,
      )}
    >
      <span className={cx("h-2 w-2 rounded-[2px]", priorityMarkClasses[level])} />
      {priorityLabel[level]}
    </span>
  );
}
