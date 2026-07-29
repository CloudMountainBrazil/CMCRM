import { Badge } from "design-system";
import { useSetupStepGroup } from "./SetupWizardContext";
import { SetupStepCard } from "./SetupStepCard";

const SYSTEM_CHECKS = [
  "Conexão com o CMSaaS (organização e assinatura)",
  "Provedor de IA padrão (CloudMountain)",
  "Armazenamento local do progresso da configuração",
];

/** `/setup/welcome` — etapas "Boas-vindas" e "Sistema" (doc 08 Fase 5). */
export function WelcomeStepPage() {
  const { localIndex, isFirstOverall, next, prev } = useSetupStepGroup(["welcome", "system"]);

  if (localIndex === 0) {
    return (
      <SetupStepCard
        title="Bem-vindo ao CMCRM"
        description="Vamos configurar sua organização em poucos passos: administrador, dados da empresa, equipes, pipeline de vendas, usuários, inteligência artificial e integrações."
        onBack={prev}
        backDisabled={isFirstOverall}
        onNextWithoutForm={next}
        nextLabel="Começar"
      >
        <ul className="flex flex-col gap-1.5 font-sans text-[12.5px] text-text-soft">
          <li>1. Administrador e organização</li>
          <li>2. Equipes e pipeline de vendas</li>
          <li>3. Usuários e inteligência artificial</li>
          <li>4. Integrações e revisão final</li>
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
          <li key={label} className="flex items-center justify-between gap-3 border-b border-border py-1.5 last:border-none">
            <span className="font-sans text-[12.5px] text-text">{label}</span>
            <Badge variant="success">OK</Badge>
          </li>
        ))}
      </ul>
    </SetupStepCard>
  );
}
