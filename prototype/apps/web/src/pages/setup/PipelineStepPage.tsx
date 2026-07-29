import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";
import { pipeline } from "mock-data";
import { Button, Field, Input, Select } from "design-system";
import { useSetupStepGroup } from "./SetupWizardContext";
import { SetupStepCard } from "./SetupStepCard";
import { PERFIL_OPTIONS, type SetupPipelineData, type SetupUsersData } from "./steps";

const pipelineSchema = z
  .object({
    modo: z.enum(["padrao", "personalizado"]),
    nomePersonalizado: z.string().optional(),
  })
  .superRefine((values, ctx) => {
    if (values.modo === "personalizado" && !values.nomePersonalizado?.trim()) {
      ctx.addIssue({ code: "custom", message: "Informe o nome do pipeline personalizado.", path: ["nomePersonalizado"] });
    }
  });

function PipelineSubStep({
  defaultValues,
  onSubmit,
  onBack,
}: {
  defaultValues?: SetupPipelineData;
  onSubmit: (values: SetupPipelineData) => void;
  onBack: () => void;
}) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<SetupPipelineData>({
    resolver: zodResolver(pipelineSchema),
    defaultValues: { modo: "padrao", nomePersonalizado: "", ...defaultValues },
  });
  const modo = watch("modo");

  return (
    <SetupStepCard title="Escolha o pipeline de vendas" onBack={onBack} formId="setup-pipeline-form">
      <form id="setup-pipeline-form" className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <button
          type="button"
          data-selected={modo === "padrao"}
          onClick={() => setValue("modo", "padrao", { shouldValidate: true })}
          className="flex flex-col gap-1 rounded-ds border border-border p-3.5 text-left hover:bg-neutral-50 data-[selected=true]:border-accent data-[selected=true]:bg-mist"
        >
          <span className="font-sans text-[12.5px] font-semibold text-text">{pipeline.name} (padrão)</span>
          <span className="font-sans text-[11.5px] text-text-muted">
            {pipeline.stages.map((stage) => stage.name).join(" → ")}
          </span>
        </button>
        <button
          type="button"
          data-selected={modo === "personalizado"}
          onClick={() => setValue("modo", "personalizado", { shouldValidate: true })}
          className="flex flex-col gap-1 rounded-ds border border-border p-3.5 text-left hover:bg-neutral-50 data-[selected=true]:border-accent data-[selected=true]:bg-mist"
        >
          <span className="font-sans text-[12.5px] font-semibold text-text">Pipeline personalizado</span>
          <span className="font-sans text-[11.5px] text-text-muted">Defina seu próprio nome; as etapas podem ser ajustadas depois em Administração.</span>
        </button>
        {modo === "personalizado" ? (
          <Field
            label="Nome do pipeline"
            htmlFor="pipeline-nome"
            error={Boolean(errors.nomePersonalizado)}
            help={errors.nomePersonalizado?.message}
          >
            <Input id="pipeline-nome" placeholder="Ex.: Vendas Governo" error={Boolean(errors.nomePersonalizado)} {...register("nomePersonalizado")} />
          </Field>
        ) : null}
      </form>
    </SetupStepCard>
  );
}

const usersSchema = z.object({
  convites: z.array(
    z.object({
      nome: z.string().min(1, "Informe o nome."),
      email: z.string().min(1, "Informe o e-mail.").email("Informe um e-mail válido."),
      perfil: z.string().min(1, "Selecione o perfil."),
    }),
  ),
});

function UsersSubStep({
  defaultValues,
  onSubmit,
  onBack,
}: {
  defaultValues?: SetupUsersData;
  onSubmit: (values: SetupUsersData) => void;
  onBack: () => void;
}) {
  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<SetupUsersData>({
    resolver: zodResolver(usersSchema),
    defaultValues: defaultValues ?? { convites: [] },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "convites" });

  return (
    <SetupStepCard title="Convide usuários" description="Opcional — você também pode convidar depois em Administração." onBack={onBack} formId="setup-users-form">
      <form id="setup-users-form" className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        {fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-1 gap-2 border-b border-border pb-3 last:border-none sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
            <Field
              label="Nome"
              htmlFor={`user-nome-${field.id}`}
              error={Boolean(errors.convites?.[index]?.nome)}
              help={errors.convites?.[index]?.nome?.message}
            >
              <Input id={`user-nome-${field.id}`} placeholder="Nome completo" error={Boolean(errors.convites?.[index]?.nome)} {...register(`convites.${index}.nome`)} />
            </Field>
            <Field
              label="E-mail"
              htmlFor={`user-email-${field.id}`}
              error={Boolean(errors.convites?.[index]?.email)}
              help={errors.convites?.[index]?.email?.message}
            >
              <Input id={`user-email-${field.id}`} type="email" placeholder="pessoa@empresa.com" error={Boolean(errors.convites?.[index]?.email)} {...register(`convites.${index}.email`)} />
            </Field>
            <Field label="Perfil" htmlFor={`user-perfil-${field.id}`} error={Boolean(errors.convites?.[index]?.perfil)}>
              <Select
                id={`user-perfil-${field.id}`}
                value={watch(`convites.${index}.perfil`)}
                onValueChange={(value) => setValue(`convites.${index}.perfil`, value, { shouldValidate: true })}
                options={PERFIL_OPTIONS}
                placeholder="Selecionar"
                error={Boolean(errors.convites?.[index]?.perfil)}
              />
            </Field>
            <Button type="button" variant="secondary" onClick={() => remove(index)}>
              Remover
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => append({ nome: "", email: "", perfil: "" })}
        >
          + Convidar usuário
        </Button>
      </form>
    </SetupStepCard>
  );
}

/** `/setup/pipeline` — etapas "Pipeline" e "Usuários". */
export function PipelineStepPage() {
  const { localIndex, next, prev, data, patchData } = useSetupStepGroup(["pipeline", "users"]);

  if (localIndex === 0) {
    return (
      <PipelineSubStep
        defaultValues={data.pipeline}
        onBack={prev}
        onSubmit={(values) => {
          patchData({ pipeline: values });
          next();
        }}
      />
    );
  }

  return (
    <UsersSubStep
      defaultValues={data.users}
      onBack={prev}
      onSubmit={(values) => {
        patchData({ users: values });
        next();
      }}
    />
  );
}
