import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

export interface FieldProps {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}

export function Field({ label, htmlFor, help, error, className, children }: FieldProps) {
  return (
    <div className={cx("flex max-w-80 flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="font-sans text-xs font-medium text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={cx("font-sans text-[11px]", error ? "text-danger" : "text-text-muted")}>
          {help}
        </span>
      ) : null}
    </div>
  );
}
