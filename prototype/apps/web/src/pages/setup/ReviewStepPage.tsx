import { useNavigate } from "@tanstack/react-router";
import { pipeline } from "mock-data";
import { signIn } from "../../shell/auth";
import { useSetupStepGroup, useSetupWizard } from "./SetupWizardContext";
import { SetupStepCard } from "./SetupStepCard";
import { PERFIL_OPTIONS } from "./steps";

const AI_MODE_LABEL: Record<string, string> = {
  cloudmountain: "Consumo CloudMountain",
  byo: "Chave própria (BYO Key)",
  pular: "Não configurada ainda",
};

const CONEXAO_LABEL: Record<string, string> = {
  conectado: "Conectado",
  pulado: "Pulado por enquanto",
};

function perfilLabel(value: string): string {
  return PERFIL_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

/** `/setup/review` — etapa "Revisão", última do wizard. */
export function ReviewStepPage() {
  const { prev, data } = useSetupStepGroup(["review"]);
  const { resetWizard } = useSetupWizard();
  const navigate = useNavigate();

  function handleFinish() {
    signIn();
    resetWizard();
    void navigate({ to: "/app/today" });
  }

  const pipelineLabel =
    data.pipeline?.modo === "personalizado" ? data.pipeline.nomePersonalizado : `${pipeline.name} (padrão)`;

  return (
    <SetupStepCard title="Revise e ative" onBack={prev} nextLabel="Concluir configuração" onNextWithoutForm={handleFinish}>
      <dl className="flex flex-col gap-2.5">
        <Row label="Administrador" value={data.admin?.nomeCompleto ?? "—"} />
        <Row label="Organização" value={data.organization?.nomeExibicao ?? "—"} />
        <Row label="Equipes" value={data.teams?.equipes.map((team) => team.nome).join(", ") || "—"} />
        <Row label="Pipeline inicial" value={pipelineLabel ?? "—"} />
        <Row
          label="Usuários convidados"
          value={
            data.users?.convites.length
              ? data.users.convites.map((user) => `${user.nome} (${perfilLabel(user.perfil)})`).join(", ")
              : "Nenhum"
          }
        />
        <Row label="IA" value={data.ai ? (AI_MODE_LABEL[data.ai.modo] ?? data.ai.modo) : "—"} />
        <Row
          label="Integrações"
          value={
            data.integrations
              ? `Google: ${CONEXAO_LABEL[data.integrations.google]} · Microsoft: ${CONEXAO_LABEL[data.integrations.microsoft]} · WhatsApp: ${CONEXAO_LABEL[data.integrations.whatsapp]}`
              : "—"
          }
        />
      </dl>
    </SetupStepCard>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-1.5 last:border-none">
      <dt className="font-sans text-[12.5px] font-medium text-text">{label}</dt>
      <dd className="text-right font-sans text-[11.5px] text-text-muted">{value}</dd>
    </div>
  );
}
