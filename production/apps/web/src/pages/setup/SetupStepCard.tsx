import type { ReactNode } from "react";
import { Button } from "design-system";

export interface SetupStepCardProps {
  title: string;
  description?: string;
  children: ReactNode;
  onBack: () => void;
  backDisabled?: boolean;
  nextLabel?: string;
  nextDisabled?: boolean;
  formId?: string;
  onNextWithoutForm?: () => void;
}

/** Casco visual comum a toda etapa do wizard (evolução do Gate D, doc 08 Fase 5). */
export function SetupStepCard({
  title,
  description,
  children,
  onBack,
  backDisabled,
  nextLabel = "Continuar",
  nextDisabled,
  formId,
  onNextWithoutForm,
}: SetupStepCardProps) {
  return (
    <div className="flex flex-col gap-4 rounded-[10px] border border-border bg-surface p-6 shadow-ds-card">
      <h2 className="font-sans text-[17px] font-semibold text-text">{title}</h2>
      {description ? (
        <p className="font-sans text-[12.5px] text-text-muted">{description}</p>
      ) : null}
      {children}
      <div className="flex items-center justify-between">
        <Button type="button" variant="secondary" onClick={onBack} disabled={backDisabled}>
          Voltar
        </Button>
        {formId ? (
          <Button type="submit" form={formId} disabled={nextDisabled}>
            {nextLabel}
          </Button>
        ) : (
          <Button type="button" onClick={onNextWithoutForm} disabled={nextDisabled}>
            {nextLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
