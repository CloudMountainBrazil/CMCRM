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
        "focus:border-accent focus:outline-none",
        error ? "border-danger" : "border-border",
        className,
      )}
      {...props}
    />
  );
}
