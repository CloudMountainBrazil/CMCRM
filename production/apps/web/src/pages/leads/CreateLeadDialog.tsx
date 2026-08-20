import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { createLead, type LeadDto, type LeadOrigin } from "../../api/leads.js";

const ORIGIN_OPTIONS: { value: LeadOrigin; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "formulario", label: "Formulário" },
  { value: "email", label: "E-mail" },
  { value: "evento", label: "Evento" },
  { value: "indicacao", label: "Indicação" },
  { value: "importacao", label: "Importação" },
  { value: "api", label: "API" },
  { value: "integracao", label: "Integração" },
  { value: "manual", label: "Manual" },
];

const createLeadSchema = z.object({
  contactName: z.string().optional(),
  origin: z.string().min(1, "Selecione a origem."),
  channelHandle: z.string().min(1, "Informe o canal/contato."),
  message: z.string().optional(),
});

type CreateLeadFormValues = z.infer<typeof createLeadSchema>;

export interface CreateLeadDialogProps {
  /** Rótulo do gatilho. O estado vazio da lista reusa este mesmo diálogo com outro rótulo. */
  triggerLabel?: string;
  onCreated: (lead: LeadDto) => void;
}

/** "+ Lead" real (Fase 3, doc 10 §3) — mesmo padrão de `CreateCompanyDialog`/`CreatePersonDialog`, real via `POST /leads`. */
export function CreateLeadDialog({ onCreated, triggerLabel = "+ Lead" }: CreateLeadDialogProps) {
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
  } = useForm<CreateLeadFormValues>({
    resolver: zodResolver(createLeadSchema),
    defaultValues: { contactName: "", origin: "manual", channelHandle: "", message: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateLeadFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const lead = await createLead({
        contactName: values.contactName || undefined,
        origin: values.origin as LeadOrigin,
        channelHandle: values.channelHandle,
        message: values.message || undefined,
      });
      onCreated(lead);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o lead.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          {triggerLabel}
        </Button>
      }
      title="Novo lead"
      description="Cria um lead real no CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field label="Nome do contato (opcional)" htmlFor="lead-contact-name">
          <Input id="lead-contact-name" {...register("contactName")} />
        </Field>
        <Field
          label="Origem"
          htmlFor="lead-origin"
          error={Boolean(errors.origin)}
          help={errors.origin?.message}
        >
          <Select
            id="lead-origin"
            value={watch("origin")}
            onValueChange={(value) => setValue("origin", value)}
            options={ORIGIN_OPTIONS}
          />
        </Field>
        <Field
          label="Canal / contato"
          htmlFor="lead-channel"
          error={Boolean(errors.channelHandle)}
          help={errors.channelHandle?.message}
        >
          <Input
            id="lead-channel"
            placeholder="Ex.: +55 11 9…, email@empresa.com"
            error={Boolean(errors.channelHandle)}
            {...register("channelHandle")}
          />
        </Field>
        <Field label="Mensagem (opcional)" htmlFor="lead-message">
          <Input id="lead-message" {...register("message")} />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar lead"}
        </Button>
      </form>
    </Dialog>
  );
}
