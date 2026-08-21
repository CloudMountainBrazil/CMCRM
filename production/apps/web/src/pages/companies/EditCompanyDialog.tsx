import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Checkbox, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { updateCompany, type CompanyDetailDto } from "../../api/companies.js";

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

const editCompanySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  sector: z.string().optional(),
  segment: z.string().optional(),
  type: z.string().optional(),
  taxId: z.string().optional(),
  domain: z.string().optional(),
  relationshipStatus: z.string().optional(),
  nextAction: z.string().optional(),
  isStrategic: z.boolean().optional(),
});

type EditCompanyFormValues = z.infer<typeof editCompanySchema>;

export interface EditCompanyDialogProps {
  company: CompanyDetailDto;
  onUpdated: (company: CompanyDetailDto) => void;
  /**
   * F03 (doc 21) — abertura controlada de fora, para que o card de enriquecimento possa
   * mandar quem não tem CNPJ direto ao campo que o cadastra. Omitido, o diálogo continua
   * abrindo só pelo próprio botão "Editar", como sempre.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** "Editar" real (Fase 2) — no protótipo (Gate D) este botão só abria um toast "fora do escopo deste protótipo". */
export function EditCompanyDialog({
  company,
  onUpdated,
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: EditCompanyDialogProps) {
  const [openInterno, setOpenInterno] = useState(false);
  const open = openProp ?? openInterno;
  const setOpen = onOpenChangeProp ?? setOpenInterno;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EditCompanyFormValues>({
    resolver: zodResolver(editCompanySchema),
    defaultValues: {
      name: company.name,
      sector: company.sector,
      segment: company.segment ?? "",
      type: company.type,
      taxId: company.taxId ?? "",
      domain: company.domain ?? "",
      relationshipStatus: company.relationshipStatus,
      nextAction: company.nextAction ?? "",
      isStrategic: company.isStrategic,
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: EditCompanyFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await updateCompany(company.id, {
        name: values.name,
        sector: values.sector,
        segment: values.segment || undefined,
        type: values.type,
        taxId: values.taxId || undefined,
        domain: values.domain || undefined,
        relationshipStatus: values.relationshipStatus,
        nextAction: values.nextAction || undefined,
        isStrategic: values.isStrategic,
      });
      onUpdated(updated);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a empresa.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Editar
        </Button>
      }
      title={`Editar ${company.name}`}
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="edit-company-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="edit-company-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Tipo" htmlFor="edit-company-type">
          <Select
            id="edit-company-type"
            value={watch("type")}
            onValueChange={(value) => setValue("type", value)}
            options={TYPE_OPTIONS}
          />
        </Field>
        <Field label="Setor" htmlFor="edit-company-sector">
          <Input id="edit-company-sector" {...register("sector")} />
        </Field>
        <Field label="Segmento (opcional)" htmlFor="edit-company-segment">
          <Input id="edit-company-segment" {...register("segment")} />
        </Field>
        <Field label="CNPJ (opcional)" htmlFor="edit-company-taxid">
          <Input id="edit-company-taxid" {...register("taxId")} />
        </Field>
        <Field label="Domínio (opcional)" htmlFor="edit-company-domain">
          <Input id="edit-company-domain" {...register("domain")} />
        </Field>
        <Field label="Status do relacionamento" htmlFor="edit-company-status">
          <Input id="edit-company-status" {...register("relationshipStatus")} />
        </Field>
        <Field label="Próxima ação (opcional)" htmlFor="edit-company-next">
          <Input id="edit-company-next" {...register("nextAction")} />
        </Field>
        <label
          htmlFor="edit-company-strategic"
          className="flex cursor-pointer items-center gap-2 py-1"
        >
          <Checkbox id="edit-company-strategic" {...register("isStrategic")} />
          <span className="font-sans text-xs text-text">
            Conta estratégica
            <span className="ml-1 text-text-muted">
              — marcar dispara enriquecimento automático real de contatos + análise de IA (doc 12
              Fase 16)
            </span>
          </span>
        </label>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Salvando…" : "Salvar alterações"}
        </Button>
      </form>
    </Dialog>
  );
}
