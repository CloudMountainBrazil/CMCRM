import { useSetupStepGroup } from "./SetupWizardContext.js";
import { SetupStepCard } from "./SetupStepCard.js";

const NEXT_STEPS = [
  "1. Administrador: nome, e-mail e senha de quem vai gerenciar a organização",
  "2. Organização: dados da empresa, como nome, CNPJ, fuso horário e moeda",
  "3. Equipes: as equipes iniciais da organização",
];

/** `/setup/welcome` — etapas "Boas-vindas" e "Próximos passos" (evolução do Gate D, doc 08 Fase 5). */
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
        <ul className="flex flex-col gap-1.5 font-sans type-aux text-text-soft">
          <li>1. Administrador e organização</li>
          <li>2. Equipes iniciais</li>
        </ul>
      </SetupStepCard>
    );
  }

  return (
    <SetupStepCard
      title="Próximos passos"
      description="Nas próximas telas você informa os dados abaixo. Ao final, a organização é criada e você entra pelo login."
      onBack={prev}
      onNextWithoutForm={next}
    >
      <ul className="flex flex-col gap-1.5 font-sans type-aux text-text-soft">
        {NEXT_STEPS.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
    </SetupStepCard>
  );
}
