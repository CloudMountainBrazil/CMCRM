import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "@tanstack/react-router";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button, Field, Input, Select } from "design-system";
import { POLITICA_PADRAO, senhaCumprePolitica } from "password-policy";
import { bootstrapOrganization } from "../../api/organizations.js";
import { ApiError } from "../../api/client.js";
import { CnpjEnrichmentField } from "../../shared/CnpjEnrichmentField.js";
import { useSetupStepGroup } from "./SetupWizardContext.js";
import { SetupStepCard } from "./SetupStepCard.js";
import { RequisitosDeSenha } from "../RequisitosDeSenha.js";
import type { SetupAdminData, SetupOrganizationData, SetupTeamsData } from "./steps.js";

const adminSchema = z
  .object({
    nomeCompleto: z.string().min(2, "Informe o nome completo."),
    email: z.string().min(1, "Informe o e-mail.").email("Informe um e-mail válido."),
    /**
     * F4 do doc 17: era `min(8)`, e o número estava ERRADO desde a F3 — o servidor passou a
     * recusar a senha do administrador contra `POLITICA_PADRAO` (12 caracteres, número e
     * caractere especial), que é o que vale numa organização que ainda não existe e portanto não
     * tem linha em `password_policies`. Uma senha de 8 passava aqui e era recusada lá, na única
     * tela em que ninguém tem a quem recorrer.
     *
     * `senhaCumprePolitica` é a MESMA função que `violacoesDaPolitica` usa no servidor, do pacote
     * `password-policy`. A mensagem é curta de propósito: quem diz o que falta é a lista de
     * requisitos abaixo do campo, acendendo enquanto se digita.
     */
    senha: z.string().refine((valor) => senhaCumprePolitica(valor, POLITICA_PADRAO), {
      message: "A senha não cumpre a política.",
    }),
    confirmarSenha: z.string().min(1, "Confirme a senha."),
  })
  .refine((values) => values.senha === values.confirmarSenha, {
    message: "As senhas não coincidem.",
    path: ["confirmarSenha"],
  });

function AdminSubStep({
  defaultValues,
  onSubmit,
  onBack,
}: {
  defaultValues?: SetupAdminData;
  onSubmit: (values: SetupAdminData) => void;
  onBack: () => void;
}) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<z.infer<typeof adminSchema>>({
    resolver: zodResolver(adminSchema),
    defaultValues: { nomeCompleto: "", email: "", senha: "", confirmarSenha: "", ...defaultValues },
  });
  /**
   * `useWatch` e não `watch()`: a lista de requisitos precisa reagir a cada tecla (`getValues` não
   * dispara re-render), mas `watch()` desliga o React Compiler no componente inteiro — o lint diz
   * literalmente "returns a `watch()` function which cannot be memoized safely". `useWatch` faz a
   * mesma coisa por assinatura, e é um hook que o compilador entende.
   */
  const senhaDigitada = useWatch({ control, name: "senha" }) ?? "";

  return (
    <SetupStepCard
      title="Crie o administrador da instalação"
      onBack={onBack}
      formId="setup-admin-form"
    >
      <form
        id="setup-admin-form"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={handleSubmit((values) =>
          onSubmit({ nomeCompleto: values.nomeCompleto, email: values.email, senha: values.senha }),
        )}
      >
        <Field
          label="Nome completo"
          htmlFor="admin-nome"
          error={Boolean(errors.nomeCompleto)}
          help={errors.nomeCompleto?.message}
        >
          <Input
            id="admin-nome"
            placeholder="Seu nome"
            error={Boolean(errors.nomeCompleto)}
            {...register("nomeCompleto")}
          />
        </Field>
        <Field
          label="E-mail"
          htmlFor="admin-email"
          error={Boolean(errors.email)}
          help={errors.email?.message}
        >
          <Input
            id="admin-email"
            type="email"
            placeholder="voce@empresa.com"
            error={Boolean(errors.email)}
            {...register("email")}
          />
        </Field>
        <Field
          label="Senha"
          htmlFor="admin-senha"
          error={Boolean(errors.senha)}
          help={errors.senha?.message}
        >
          <Input
            id="admin-senha"
            type="password"
            placeholder="••••••••"
            autoComplete="new-password"
            error={Boolean(errors.senha)}
            {...register("senha")}
          />
        </Field>
        {/*
          F4: os requisitos acendem enquanto se digita, com a MESMA função que o servidor usa para
          recusar. A organização ainda não existe, então vale `POLITICA_PADRAO` — o mesmo padrão de
          fábrica que `OrganizationsService.bootstrap` aplica do outro lado.
        */}
        <RequisitosDeSenha senha={senhaDigitada} politica={POLITICA_PADRAO} />
        <Field
          label="Confirmar"
          htmlFor="admin-confirmar"
          error={Boolean(errors.confirmarSenha)}
          help={errors.confirmarSenha?.message}
        >
          <Input
            id="admin-confirmar"
            type="password"
            placeholder="••••••••"
            error={Boolean(errors.confirmarSenha)}
            {...register("confirmarSenha")}
          />
        </Field>
      </form>
    </SetupStepCard>
  );
}

const organizationSchema = z.object({
  nomeExibicao: z.string().min(2, "Informe o nome de exibição."),
  razaoSocial: z.string().min(2, "Informe a razão social."),
  cnpj: z.string().min(14, "Informe um CNPJ válido."),
  pais: z.string().min(1, "Selecione o país."),
  fusoHorario: z.string().min(1, "Selecione o fuso horário."),
  moeda: z.string().min(1, "Selecione a moeda."),
});

function OrganizationSubStep({
  defaultValues,
  onSubmit,
  onBack,
}: {
  defaultValues?: SetupOrganizationData;
  onSubmit: (values: SetupOrganizationData) => void;
  onBack: () => void;
}) {
  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<Omit<SetupOrganizationData, "idioma">>({
    resolver: zodResolver(organizationSchema),
    defaultValues: {
      nomeExibicao: "",
      razaoSocial: "",
      cnpj: "",
      pais: "Brasil",
      fusoHorario: "America/Sao_Paulo",
      moeda: "BRL",
      ...defaultValues,
    },
  });

  return (
    <SetupStepCard title="Dados da organização" onBack={onBack} formId="setup-organization-form">
      <form
        id="setup-organization-form"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={handleSubmit((values) => onSubmit({ ...values, idioma: "pt-BR" }))}
      >
        <Field
          label="Nome de exibição"
          htmlFor="org-nome"
          error={Boolean(errors.nomeExibicao)}
          help={errors.nomeExibicao?.message}
        >
          <Input
            id="org-nome"
            placeholder="Nome da empresa"
            error={Boolean(errors.nomeExibicao)}
            {...register("nomeExibicao")}
          />
        </Field>
        <Field
          label="Razão social"
          htmlFor="org-razao"
          error={Boolean(errors.razaoSocial)}
          help={errors.razaoSocial?.message}
        >
          <Input
            id="org-razao"
            placeholder="Razão social Ltda."
            error={Boolean(errors.razaoSocial)}
            {...register("razaoSocial")}
          />
        </Field>
        <CnpjEnrichmentField
          id="org-cnpj"
          label="Identificação fiscal (CNPJ)"
          value={watch("cnpj")}
          onChange={(cnpj) => setValue("cnpj", cnpj, { shouldValidate: true })}
          onEnriched={(enrichment) => {
            if (enrichment.legalName)
              setValue("razaoSocial", enrichment.legalName, { shouldValidate: true });
          }}
          error={Boolean(errors.cnpj)}
          help={errors.cnpj?.message}
        />
        <Field label="País" htmlFor="org-pais">
          <Select
            id="org-pais"
            value={watch("pais")}
            onValueChange={(value) => setValue("pais", value, { shouldValidate: true })}
            options={[{ value: "Brasil", label: "Brasil" }]}
          />
        </Field>
        <Field label="Fuso horário" htmlFor="org-fuso">
          <Select
            id="org-fuso"
            value={watch("fusoHorario")}
            onValueChange={(value) => setValue("fusoHorario", value, { shouldValidate: true })}
            options={[{ value: "America/Sao_Paulo", label: "América/São Paulo" }]}
          />
        </Field>
        <Field label="Moeda padrão" htmlFor="org-moeda">
          <Select
            id="org-moeda"
            value={watch("moeda")}
            onValueChange={(value) => setValue("moeda", value, { shouldValidate: true })}
            options={[{ value: "BRL", label: "BRL — Real" }]}
          />
        </Field>
      </form>
    </SetupStepCard>
  );
}

const teamsSchema = z.object({
  equipes: z
    .array(z.object({ nome: z.string().min(1, "Informe o nome da equipe.") }))
    .min(1, "Adicione pelo menos uma equipe."),
});

function TeamsSubStep({
  defaultValues,
  onBack,
  onSubmitReal,
  submitting,
  submitError,
}: {
  defaultValues?: SetupTeamsData;
  onBack: () => void;
  onSubmitReal: (values: SetupTeamsData) => void;
  submitting: boolean;
  submitError: string | null;
}) {
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<SetupTeamsData>({
    resolver: zodResolver(teamsSchema),
    defaultValues: defaultValues ?? { equipes: [{ nome: "" }] },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "equipes" });

  return (
    <SetupStepCard
      title="Crie as equipes iniciais"
      onBack={onBack}
      formId="setup-teams-form"
      nextLabel={submitting ? "Criando organização…" : "Concluir instalação"}
      nextDisabled={submitting}
    >
      <form
        id="setup-teams-form"
        className="flex flex-col gap-3"
        noValidate
        onSubmit={handleSubmit(onSubmitReal)}
      >
        {fields.map((field, index) => (
          <div key={field.id} className="flex items-end gap-2">
            <Field
              className="max-w-none flex-1"
              label={`Equipe ${index + 1}`}
              htmlFor={`team-${field.id}`}
              error={Boolean(errors.equipes?.[index]?.nome)}
              help={errors.equipes?.[index]?.nome?.message}
            >
              <Input
                id={`team-${field.id}`}
                placeholder="Nome da equipe"
                error={Boolean(errors.equipes?.[index]?.nome)}
                {...register(`equipes.${index}.nome`)}
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() => remove(index)}
              disabled={fields.length === 1}
            >
              Remover
            </Button>
          </div>
        ))}
        {errors.equipes?.root ? (
          <InlineError
            message={errors.equipes.root.message ?? "Erro de validação."}
            className="text-[11px]"
          />
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => append({ nome: "" })}
        >
          + Equipe
        </Button>
        {submitError ? <InlineError message={submitError} /> : null}
      </form>
    </SetupStepCard>
  );
}

/**
 * `/setup/organization` — etapas "Administrador", "Organização" e "Equipes". Fase 1 (doc
 * 10 §3): ao concluir "Equipes", chama `POST /organizations/bootstrap` de verdade — o
 * tenant passa a existir no Postgres/Keycloak reais neste ponto, não antes. Sucesso leva a
 * `/login` (login real via Keycloak, já construído na Fase 0) — o wizard não tenta logar o
 * usuário automaticamente, ele entra pelo mesmo fluxo OIDC de qualquer outro usuário.
 */
export function OrganizationStepPage() {
  const { localIndex, next, prev, data, patchData } = useSetupStepGroup([
    "admin",
    "organization",
    "teams",
  ]);
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (localIndex === 0) {
    return (
      <AdminSubStep
        defaultValues={data.admin}
        onBack={prev}
        onSubmit={(values) => {
          patchData({ admin: values });
          next();
        }}
      />
    );
  }

  if (localIndex === 1) {
    return (
      <OrganizationSubStep
        defaultValues={data.organization}
        onBack={prev}
        onSubmit={(values) => {
          patchData({ organization: values });
          next();
        }}
      />
    );
  }

  return (
    <TeamsSubStep
      defaultValues={data.teams}
      onBack={prev}
      submitting={submitting}
      submitError={submitError}
      onSubmitReal={(values) => {
        if (!data.admin || !data.organization) return;
        setSubmitting(true);
        setSubmitError(null);
        bootstrapOrganization({
          admin: data.admin,
          organization: {
            nomeExibicao: data.organization.nomeExibicao,
            razaoSocial: data.organization.razaoSocial,
            cnpj: data.organization.cnpj,
            pais: data.organization.pais,
            fusoHorario: data.organization.fusoHorario,
            moeda: data.organization.moeda,
          },
          teams: values.equipes,
        })
          .then(() => {
            localStorage.removeItem("cmcrm.setup");
            void navigate({ to: "/login" });
          })
          .catch((error: unknown) => {
            setSubmitting(false);
            setSubmitError(
              error instanceof ApiError
                ? error.message
                : "Não foi possível concluir a instalação. Tente novamente.",
            );
          });
      }}
    />
  );
}
