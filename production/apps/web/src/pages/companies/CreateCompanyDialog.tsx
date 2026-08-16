import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { createCompany, type CompanyDetailDto } from "../../api/companies.js";
import { CnpjEnrichmentField } from "../../shared/CnpjEnrichmentField.js";

const TYPE_OPTIONS = [
  { value: "prospect", label: "Prospect" },
  { value: "cliente", label: "Cliente" },
  { value: "parceiro", label: "Parceiro" },
  { value: "distribuidor", label: "Distribuidor" },
  { value: "integrador", label: "Integrador" },
  { value: "fornecedor", label: "Fornecedor" },
  { value: "concorrente", label: "Concorrente" },
  { value: "orgao-publico", label: "Órgão público" },
];

const createCompanySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  legalName: z.string().optional(),
  sector: z.string().optional(),
  segment: z.string().optional(),
  type: z.string().optional(),
  taxId: z.string().optional(),
  domain: z.string().optional(),
  relationshipStatus: z.string().optional(),
});

type CreateCompanyFormValues = z.infer<typeof createCompanySchema>;

export interface CreateCompanyDialogProps {
  onCreated: (company: CompanyDetailDto) => void;
}

/**
 * "+ Empresa" real (Fase 2, doc 10 §3) — no protótipo (Gate D) este botão só abria um toast
 * "fora do escopo"; aqui cria de verdade via `POST /companies`, mesmo padrão de dialog real
 * já usado por `InviteUserDialog` (Fase 1).
 */
export function CreateCompanyDialog({ onCreated }: CreateCompanyDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateCompanyFormValues>({
    resolver: zodResolver(createCompanySchema),
    defaultValues: {
      name: "",
      legalName: "",
      sector: "",
      segment: "",
      type: "prospect",
      taxId: "",
      domain: "",
      relationshipStatus: "",
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateCompanyFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const company = await createCompany({
        name: values.name,
        legalName: values.legalName || undefined,
        sector: values.sector || undefined,
        segment: values.segment || undefined,
        type: values.type || undefined,
        taxId: values.taxId || undefined,
        domain: values.domain || undefined,
        relationshipStatus: values.relationshipStatus || undefined,
      });
      onCreated(company);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a empresa.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          + Empresa
        </Button>
      }
      title="Nova empresa"
      description="Cria uma empresa real no CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="company-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="company-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Tipo" htmlFor="company-type">
          <Select
            id="company-type"
            value={watch("type")}
            onValueChange={(value) => setValue("type", value)}
            options={TYPE_OPTIONS}
          />
        </Field>
        <Field label="Setor" htmlFor="company-sector">
          <Input id="company-sector" {...register("sector")} />
        </Field>
        <Field label="Segmento (opcional)" htmlFor="company-segment">
          <Input id="company-segment" {...register("segment")} />
        </Field>
        <CnpjEnrichmentField
          id="company-taxid"
          label="CNPJ (opcional)"
          value={watch("taxId") ?? ""}
          onChange={(value) => setValue("taxId", value)}
          onEnriched={(enrichment) => {
            if (enrichment.legalName) setValue("legalName", enrichment.legalName);
          }}
        />
        <Field label="Razão social (opcional)" htmlFor="company-legalname">
          <Input id="company-legalname" {...register("legalName")} />
        </Field>
        <Field label="Domínio (opcional)" htmlFor="company-domain">
          <Input id="company-domain" placeholder="empresa.com.br" {...register("domain")} />
        </Field>
        <Field label="Status do relacionamento (opcional)" htmlFor="company-status">
          <Input
            id="company-status"
            placeholder="Ex.: Em prospecção"
            {...register("relationshipStatus")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar empresa"}
        </Button>
      </form>
    </Dialog>
  );
}
