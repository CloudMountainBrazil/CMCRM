import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { createOpportunity, type OpportunityDetailDto } from "../../api/opportunities.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { CompanySearchField } from "./CompanySearchField.js";

const createOpportunitySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  value: z.string().optional(),
  ownerUserId: z.string().optional(),
  origin: z.string().optional(),
});

type CreateOpportunityFormValues = z.infer<typeof createOpportunitySchema>;

export interface CreateOpportunityDialogProps {
  onCreated: (opportunity: OpportunityDetailDto) => void;
}

/**
 * "+ Oportunidade" real (Fase 3, doc 10 §3) — no protótipo este botão só disparava um
 * toast "fora do escopo"; aqui cria de verdade via `POST /opportunities`, mesmo padrão de
 * dialog real já usado por `CreateCompanyDialog`/`CreatePersonDialog`. `pipelineId`/
 * `stageId` não são pedidos aqui — o backend usa o pipeline default e a primeira etapa
 * quando omitidos (contrato real desta fase), então a oportunidade sempre nasce em "Novo
 * Lead" e o usuário a move pelo Kanban a partir daí.
 */
export function CreateOpportunityDialog({ onCreated }: CreateOpportunityDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateOpportunityFormValues>({
    resolver: zodResolver(createOpportunitySchema),
    defaultValues: { name: "", value: "", ownerUserId: "", origin: "" },
  });

  useEffect(() => {
    if (open) listUsers().then(setUsers);
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setCompanyId(null);
      setCompanyName(null);
    }
  }

  async function onSubmit(values: CreateOpportunityFormValues) {
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedValue = values.value?.trim() ? Number(values.value.replace(",", ".")) : undefined;
      const opportunity = await createOpportunity({
        name: values.name,
        companyId,
        ownerUserId: values.ownerUserId || undefined,
        origin: values.origin || undefined,
        value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
      });
      onCreated(opportunity);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a oportunidade.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          + Oportunidade
        </Button>
      }
      title="Nova oportunidade"
      description="Cria uma oportunidade real no CMCRM, na primeira etapa do pipeline padrão."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="opportunity-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="opportunity-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Empresa" htmlFor="opportunity-company" error={!companyId && Boolean(error)}>
          <CompanySearchField
            id="opportunity-company"
            onSelect={(company) => {
              setCompanyId(company.id);
              setCompanyName(company.name);
            }}
          />
          {companyName ? (
            <p className="mt-1 font-sans text-[11px] text-text-muted">Selecionada: {companyName}</p>
          ) : null}
        </Field>
        <Field label="Valor (opcional)" htmlFor="opportunity-value">
          <Input
            id="opportunity-value"
            inputMode="decimal"
            placeholder="0,00"
            {...register("value")}
          />
        </Field>
        <Field label="Responsável (opcional)" htmlFor="opportunity-owner">
          <Select
            id="opportunity-owner"
            value={watch("ownerUserId")}
            onValueChange={(value) => setValue("ownerUserId", value)}
            placeholder="Sem responsável"
            options={users.map((user) => ({ value: user.id, label: user.name }))}
          />
        </Field>
        <Field label="Origem (opcional)" htmlFor="opportunity-origin">
          <Input
            id="opportunity-origin"
            placeholder="Ex.: Indicação, WhatsApp…"
            {...register("origin")}
          />
        </Field>
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar oportunidade"}
        </Button>
      </form>
    </Dialog>
  );
}
