import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Field, Input, Select } from "design-system";
import { useSetupStepGroup } from "./SetupWizardContext";
import { SetupStepCard } from "./SetupStepCard";
import type { AiModo, SetupAiData } from "./steps";

const aiSchema = z
  .object({
    modo: z.enum(["cloudmountain", "byo", "pular"]),
    provedor: z.string().optional(),
    apiKey: z.string().optional(),
  })
  .superRefine((values, ctx) => {
    if (values.modo === "byo") {
      if (!values.provedor?.trim()) {
        ctx.addIssue({ code: "custom", message: "Selecione o provedor.", path: ["provedor"] });
      }
      if (!values.apiKey?.trim()) {
        ctx.addIssue({ code: "custom", message: "Informe a chave de API.", path: ["apiKey"] });
      }
    }
  });

const CHOICES: { value: AiModo; title: string; description: string }[] = [
  {
    value: "cloudmountain",
    title: "Consumo CloudMountain",
    description: "A CloudMountain fornece acesso e mede o consumo conforme o plano.",
  },
  {
    value: "byo",
    title: "Chave própria (BYO Key)",
    description: "Cadastre suas credenciais de provedores autorizados.",
  },
  {
    value: "pular",
    title: "Pular por enquanto",
    description: "Ativar IA depois, em Administração.",
  },
];

/** `/setup/ai` — etapa "IA", reproduzindo os cartões de `administracao-setup-v1.html`. */
export function AiStepPage() {
  const { next, prev, data, patchData } = useSetupStepGroup(["ai"]);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<SetupAiData>({
    resolver: zodResolver(aiSchema),
    defaultValues: { modo: "cloudmountain", provedor: "", apiKey: "", ...data.ai },
  });
  const modo = watch("modo");

  function onSubmit(values: SetupAiData) {
    patchData({ ai: values });
    next();
  }

  return (
    <SetupStepCard title="Configuração de Inteligência Artificial" onBack={prev} formId="setup-ai-form">
      <form id="setup-ai-form" className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        {CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            data-selected={modo === choice.value}
            onClick={() => setValue("modo", choice.value, { shouldValidate: true })}
            className="flex flex-col gap-1 rounded-ds border border-border p-3.5 text-left hover:bg-neutral-50 data-[selected=true]:border-accent data-[selected=true]:bg-mist"
          >
            <span className="font-sans text-[12.5px] font-semibold text-text">{choice.title}</span>
            <span className="font-sans text-[11.5px] text-text-muted">{choice.description}</span>
          </button>
        ))}
        {modo === "byo" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Provedor" htmlFor="ai-provedor" error={Boolean(errors.provedor)} help={errors.provedor?.message}>
              <Select
                id="ai-provedor"
                value={watch("provedor")}
                onValueChange={(value) => setValue("provedor", value, { shouldValidate: true })}
                options={[
                  { value: "openai", label: "OpenAI" },
                  { value: "anthropic", label: "Anthropic" },
                ]}
                placeholder="Selecionar"
                error={Boolean(errors.provedor)}
              />
            </Field>
            <Field label="Chave de API" htmlFor="ai-apikey" error={Boolean(errors.apiKey)} help={errors.apiKey?.message}>
              <Input id="ai-apikey" type="password" placeholder="sk-..." error={Boolean(errors.apiKey)} {...register("apiKey")} />
            </Field>
          </div>
        ) : null}
      </form>
    </SetupStepCard>
  );
}
