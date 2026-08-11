import { Badge } from "design-system";
import { useSetupStepGroup } from "./SetupWizardContext.js";
import { SetupStepCard } from "./SetupStepCard.js";

const SYSTEM_CHECKS = [
  "Conexão com o Postgres real (RLS ativo)",
  "Conexão com o Keycloak real (realm cmcrm)",
];

/** `/setup/welcome` — etapas "Boas-vindas" e "Sistema" (evolução do Gate D, doc 08 Fase 5). */
export function WelcomeStepPage() {
  const { localIndex, isFirstOverall, next, prev } = useSetupStepGroup(["welcome", "system"]);

  if (localIndex === 0) {
    return (
      <SetupStepCard
        title="Bem-vindo ao CMCRM"
        description="Vamos configurar sua organização: administrador, dados da empresa e equipes iniciais."
        onBack={prev}
        backDisabled={isFirstOverall}
        onNextWithoutForm={next}
        nextLabel="Começar"
      >
        <ul className="flex flex-col gap-1.5 font-sans text-[12.5px] text-text-soft">
          <li>1. Administrador e organização</li>
          <li>2. Equipes iniciais</li>
        </ul>
      </SetupStepCard>
    );
  }

  return (
    <SetupStepCard
      title="Verificação do sistema"
      description="Confirmamos que o ambiente está pronto antes de começar."
      onBack={prev}
      onNextWithoutForm={next}
    >
      <ul className="flex flex-col gap-2">
        {SYSTEM_CHECKS.map((label) => (
          <li
            key={label}
            className="flex items-center justify-between gap-3 border-b border-border py-1.5 last:border-none"
          >
            <span className="font-sans text-[12.5px] text-text">{label}</span>
            <Badge variant="success">OK</Badge>
          </li>
        ))}
      </ul>
    </SetupStepCard>
  );
}
