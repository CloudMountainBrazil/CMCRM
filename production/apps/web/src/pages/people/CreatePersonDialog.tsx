import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input } from "design-system";
import { ApiError } from "../../api/client.js";
import { createPerson, type PersonListItemDto } from "../../api/people.js";

const createPersonSchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  title: z.string().optional(),
  department: z.string().optional(),
  email: z.string().email("Informe um e-mail válido.").optional().or(z.literal("")),
  phone: z.string().optional(),
});

type CreatePersonFormValues = z.infer<typeof createPersonSchema>;

export interface CreatePersonDialogProps {
  /** Quando presente, a pessoa criada já nasce vinculada a esta empresa (mesmo `POST /people` com `companyId`). */
  companyId?: string;
  triggerLabel?: string;
  onCreated: (person: PersonListItemDto) => void;
}

/** "Pessoas" real (Fase 2, doc 10 §3, módulo `people`) — reaproveitado tanto na lista standalone quanto na aba "Pessoas" da Empresa 360. */
export function CreatePersonDialog({
  companyId,
  triggerLabel = "+ Pessoa",
  onCreated,
}: CreatePersonDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreatePersonFormValues>({
    resolver: zodResolver(createPersonSchema),
    defaultValues: { name: "", title: "", department: "", email: "", phone: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreatePersonFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const person = await createPerson({
        name: values.name,
        title: values.title || undefined,
        department: values.department || undefined,
        emails: values.email ? [values.email] : undefined,
        phones: values.phone ? [values.phone] : undefined,
        companyId,
      });
      onCreated(person);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a pessoa.");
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
      title="Nova pessoa"
      description="Cria um contato real no CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="person-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="person-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Cargo (opcional)" htmlFor="person-title">
          <Input id="person-title" {...register("title")} />
        </Field>
        <Field label="Departamento (opcional)" htmlFor="person-department">
          <Input id="person-department" {...register("department")} />
        </Field>
        <Field
          label="E-mail (opcional)"
          htmlFor="person-email"
          error={Boolean(errors.email)}
          help={errors.email?.message}
        >
          <Input
            id="person-email"
            type="email"
            error={Boolean(errors.email)}
            {...register("email")}
          />
        </Field>
        <Field label="Telefone (opcional)" htmlFor="person-phone">
          <Input id="person-phone" {...register("phone")} />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar pessoa"}
        </Button>
      </form>
    </Dialog>
  );
}
