import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import { createPerson, type PersonListItemDto } from "../../api/people.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";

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

/**
 * "Pessoas" real (Fase 2, doc 10 §3, módulo `people`) — reaproveitado tanto na lista standalone
 * quanto na aba "Pessoas" da Empresa 360.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de
 * `CreateEconomicGroupDialog.tsx`.
 */
function CreatePersonDialogInterno({
  companyId,
  triggerLabel = "+ Pessoa",
  onCreated,
}: CreatePersonDialogProps) {
  const podeEscrever = usePodeEscrever();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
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
      setCustomFieldValues({});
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
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
      });
      onCreated(person);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a pessoa.");
    } finally {
      setSubmitting(false);
    }
  }

  const escrita = useEscritaBloqueada();

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Trigger asChild>
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {triggerLabel}
        </button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                Nova pessoa
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <RadixDialog.Description className="font-sans type-aux text-text-soft">
              Cria um contato real no CMCRM.
            </RadixDialog.Description>
            <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="person-name" className="type-eyebrow text-text-soft">
                  Nome
                </label>
                <input
                  id="person-name"
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.name ? "border-danger" : "border-border-strong"}`}
                  {...register("name")}
                />
                {errors.name ? (
                  <span className="font-sans type-aux text-danger">{errors.name.message}</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="person-title" className="type-eyebrow text-text-soft">
                  Cargo (opcional)
                </label>
                <input
                  id="person-title"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("title")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="person-department" className="type-eyebrow text-text-soft">
                  Departamento (opcional)
                </label>
                <input
                  id="person-department"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("department")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="person-email" className="type-eyebrow text-text-soft">
                  E-mail (opcional)
                </label>
                <input
                  id="person-email"
                  type="email"
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.email ? "border-danger" : "border-border-strong"}`}
                  {...register("email")}
                />
                {errors.email ? (
                  <span className="font-sans type-aux text-danger">{errors.email.message}</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="person-phone" className="type-eyebrow text-text-soft">
                  Telefone (opcional)
                </label>
                <input
                  id="person-phone"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("phone")}
                />
              </div>
              <CustomFieldsCreateFields
                entityType="person"
                values={customFieldValues}
                onChange={(definitionId, value) =>
                  setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
                }
              />
              {error ? <InlineError message={error} /> : null}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting ? "Criando…" : "Criar pessoa"}
              </button>
            </form>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreatePersonDialog(props: ComponentProps<typeof CreatePersonDialogInterno>) {
  return (
    <ComEscrita>
      <CreatePersonDialogInterno {...props} />
    </ComEscrita>
  );
}
