import type { ReactNode } from "react";
import { Button } from "./ui.js";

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
    <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-6 shadow-sm">
      <h2 className="type-card-title text-text">{title}</h2>
      {description ? <p className="font-sans type-aux text-text-muted">{description}</p> : null}
      {children}
      {/* O clique não tira o foco do campo antes de terminar: o CNPJ consulta ao perder o foco, a
          mensagem empurrava o botão e o primeiro clique se perdia. */}
      <div
        className="flex items-center justify-between"
        onMouseDown={(event) => event.preventDefault()}
      >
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
