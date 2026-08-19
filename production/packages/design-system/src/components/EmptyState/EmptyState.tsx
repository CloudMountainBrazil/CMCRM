import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cx(
        "flex flex-col items-start gap-2 rounded-ds border border-dashed border-border bg-neutral-50 px-6 py-7",
        className,
      )}
    >
      <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-[13px] text-text-soft">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
