import { SETUP_STEPS } from "./steps.js";

export interface SetupStepperProps {
  current: number;
}

function stepDotClass(done: boolean, isCurrent: boolean): string {
  if (done) return "bg-success";
  if (isCurrent) return "bg-accent";
  return "bg-neutral-300";
}

export function SetupStepper({ current }: SetupStepperProps) {
  return (
    <ol className="flex flex-wrap gap-x-3.5 gap-y-1.5" aria-label="Progresso da configuração">
      {SETUP_STEPS.map((step, index) => {
        const done = index < current;
        const isCurrent = index === current;
        return (
          <li
            key={step.key}
            className="flex items-center gap-1.5 font-sans text-[10.5px]"
            aria-current={isCurrent ? "step" : undefined}
          >
            <span
              aria-hidden="true"
              className={"h-2 w-2 rounded-full " + stepDotClass(done, isCurrent)}
            />
            <span className={isCurrent ? "font-semibold text-accent" : "text-text-muted"}>
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
