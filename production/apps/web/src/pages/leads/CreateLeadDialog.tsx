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
import { createLead, type LeadDto, type LeadOrigin } from "../../api/leads.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";

/**
 * CMCRM-025 (QA F3, 09/11/2026, U-CRMA-10): `LeadsPage.tsx`/`LeadDetailPage.tsx` exibiam o
 * slug cru de `LeadOrigin` em vez destes rótulos — exportado para as duas telas
 * reaproveitarem o MESMO mapa (mesma pasta `pages/leads/`, não é import cross-page como o
 * caso documentado de `pages/today/ui.tsx`).
 */
export const LEAD_ORIGIN_LABEL: Record<LeadOrigin, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  manual: "Manual",
};

const ORIGIN_OPTIONS: { value: LeadOrigin; label: string }[] = Object.entries(
  LEAD_ORIGIN_LABEL,
).map(([value, label]) => ({ value: value as LeadOrigin, label }));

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

/**
 * "+ Lead" real (Fase 3, doc 10 §3) — mesmo padrão de `CreateCompanyDialog`/`CreatePersonDialog`,
 * real via `POST /leads`.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de `InfoPopover.tsx`/
 * `CommandMenu.tsx`. O centramento por wrapper flex (`fixed inset-0 flex items-center
 * justify-center`) e o `pointer-events-none`/`pointer-events-auto` do wrapper/conteúdo repetem
 * o achado real do antigo `Dialog` do pacote (doc 08 Fase 7): sem isso, a área transparente do
 * wrapper intercepta o clique que fecharia o diálogo ao clicar fora.
 */
function CreateLeadDialogInterno({ onCreated, triggerLabel = "+ Lead" }: CreateLeadDialogProps) {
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
      setCustomFieldValues({});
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
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
      });
      onCreated(lead);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o lead.");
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
                Novo lead
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <RadixDialog.Description className="font-sans type-aux text-text-soft">
              Cria um lead real no CMCRM.
            </RadixDialog.Description>
            <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="lead-contact-name" className="type-eyebrow text-text-soft">
                  Nome do contato (opcional)
                </label>
                <input
                  id="lead-contact-name"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("contactName")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="lead-origin" className="type-eyebrow text-text-soft">
                  Origem
                </label>
                <select
                  id="lead-origin"
                  value={watch("origin")}
                  onChange={(event) => setValue("origin", event.target.value)}
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.origin ? "border-danger" : "border-border-strong"}`}
                >
                  {ORIGIN_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {errors.origin ? (
                  <span className="font-sans type-aux text-danger">{errors.origin.message}</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="lead-channel" className="type-eyebrow text-text-soft">
                  Canal / contato
                </label>
                <input
                  id="lead-channel"
                  placeholder="Ex.: +55 11 9…, email@empresa.com"
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.channelHandle ? "border-danger" : "border-border-strong"}`}
                  {...register("channelHandle")}
                />
                {errors.channelHandle ? (
                  <span className="font-sans type-aux text-danger">
                    {errors.channelHandle.message}
                  </span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="lead-message" className="type-eyebrow text-text-soft">
                  Mensagem (opcional)
                </label>
                <input
                  id="lead-message"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("message")}
                />
              </div>
              <CustomFieldsCreateFields
                entityType="lead"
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
                {submitting ? "Criando…" : "Criar lead"}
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
export function CreateLeadDialog(props: ComponentProps<typeof CreateLeadDialogInterno>) {
  return (
    <ComEscrita>
      <CreateLeadDialogInterno {...props} />
    </ComEscrita>
  );
}
