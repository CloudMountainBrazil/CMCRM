import { Outlet } from "@tanstack/react-router";
import logoIcon from "../../assets/logo-icon.png";
import { SetupWizardProvider, useSetupWizard } from "./SetupWizardContext.js";
import { SetupStepper } from "./SetupStepper.js";

function SetupShell() {
  const { stepIndex } = useSetupWizard();
  return (
    <div className="flex min-h-screen flex-col items-center bg-neutral-50 px-4 py-6 sm:py-10">
      <div className="flex w-full max-w-[620px] flex-col gap-4">
        <h1 className="flex items-center gap-2 font-sans text-[13px] font-semibold text-text-soft">
          <img src={logoIcon} alt="CMCRM" className="h-8 w-auto" />
          CMCRM · Configuração inicial
        </h1>
        <SetupStepper current={stepIndex} />
        <Outlet />
        <p className="text-center font-sans text-[11px] text-text-muted">
          O progresso é salvo automaticamente.
        </p>
      </div>
    </div>
  );
}

/** Componente da rota-layout `/setup` (ver `routes/setup.tsx`). */
export function SetupLayout() {
  return (
    <SetupWizardProvider>
      <SetupShell />
    </SetupWizardProvider>
  );
}
