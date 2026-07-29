import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge } from "design-system";
import { useSetupStepGroup } from "./SetupWizardContext";
import { SetupStepCard } from "./SetupStepCard";
import type { ConexaoStatus, SetupIntegrationsData } from "./steps";

const choiceSchema = z.object({
  status: z.enum(["conectado", "pulado"], "Escolha uma opção para continuar."),
});

type ChoiceForm = z.infer<typeof choiceSchema>;

function IntegrationChoiceStep({
  title,
  accountLabel,
  defaultStatus,
  onBack,
  onSubmit,
  formId,
}: {
  title: string;
  accountLabel: string;
  defaultStatus?: ConexaoStatus;
  onBack: () => void;
  onSubmit: (status: ConexaoStatus) => void;
  formId: string;
}) {
  const {
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<ChoiceForm>({
    resolver: zodResolver(choiceSchema),
    defaultValues: { status: defaultStatus },
  });
  const status = watch("status");

  return (
    <SetupStepCard title={`Conectar ${title}`} onBack={onBack} formId={formId}>
      <form id={formId} className="flex flex-col gap-3" noValidate onSubmit={handleSubmit((values) => onSubmit(values.status))}>
        <button
          type="button"
          data-selected={status === "conectado"}
          onClick={() => setValue("status", "conectado", { shouldValidate: true })}
          className="flex items-center justify-between gap-3 rounded-ds border border-border p-3.5 text-left hover:bg-neutral-50 data-[selected=true]:border-accent data-[selected=true]:bg-mist"
        >
          <span className="flex flex-col gap-0.5">
            <span className="font-sans text-[12.5px] font-semibold text-text">Conectar agora</span>
            <span className="font-sans text-[11.5px] text-text-muted">{accountLabel}</span>
          </span>
          {status === "conectado" ? <Badge variant="success">Selecionado</Badge> : null}
        </button>
        <button
          type="button"
          data-selected={status === "pulado"}
          onClick={() => setValue("status", "pulado", { shouldValidate: true })}
          className="flex items-center justify-between gap-3 rounded-ds border border-border p-3.5 text-left hover:bg-neutral-50 data-[selected=true]:border-accent data-[selected=true]:bg-mist"
        >
          <span className="flex flex-col gap-0.5">
            <span className="font-sans text-[12.5px] font-semibold text-text">Pular por enquanto</span>
            <span className="font-sans text-[11.5px] text-text-muted">Conecte depois em Administração › Integrações.</span>
          </span>
          {status === "pulado" ? <Badge variant="inactive">Selecionado</Badge> : null}
        </button>
        {errors.status ? <p className="font-sans text-[11px] text-danger">{errors.status.message}</p> : null}
      </form>
    </SetupStepCard>
  );
}

/** `/setup/integrations` — etapas "Google", "Microsoft" e "WhatsApp". */
export function IntegrationsStepPage() {
  const { localIndex, next, prev, data, patchData } = useSetupStepGroup(["google", "microsoft", "whatsapp"]);
  const integrations = data.integrations;

  function submitFor(key: keyof SetupIntegrationsData) {
    return (status: ConexaoStatus) => {
      patchData({ integrations: { ...integrations, [key]: status } as SetupIntegrationsData });
      next();
    };
  }

  if (localIndex === 0) {
    return (
      <IntegrationChoiceStep
        title="Google Workspace"
        accountLabel="Gmail + Calendar"
        defaultStatus={integrations?.google}
        onBack={prev}
        onSubmit={submitFor("google")}
        formId="setup-integrations-google-form"
      />
    );
  }

  if (localIndex === 1) {
    return (
      <IntegrationChoiceStep
        title="Microsoft 365"
        accountLabel="Outlook + Calendar"
        defaultStatus={integrations?.microsoft}
        onBack={prev}
        onSubmit={submitFor("microsoft")}
        formId="setup-integrations-microsoft-form"
      />
    );
  }

  return (
    <IntegrationChoiceStep
      title="WhatsApp comercial"
      accountLabel="Número de equipe para novos contatos"
      defaultStatus={integrations?.whatsapp}
      onBack={prev}
      onSubmit={submitFor("whatsapp")}
      formId="setup-integrations-whatsapp-form"
    />
  );
}
