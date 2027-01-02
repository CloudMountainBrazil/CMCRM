import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { createLead, type LeadDto, type LeadOrigin } from "../../api/leads.js";
import { candidatosDoErro } from "../../api/licitacoes.js";
import {
  CamposDaLicitacao,
  CandidatosDaLicitacao,
  faltaNaIdentidade,
  identidadeParaEnvio,
  identidadeVazia,
  type Identidade,
} from "../licitacoes/Identidade.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
  licitacao: "Licitação",
  manual: "Manual",
};

const ORIGIN_OPTIONS: { value: LeadOrigin; label: string }[] = Object.entries(LEAD_ORIGIN_LABEL)
  // "Licitação" é a origem do lead que o Radar cria; à mão, a licitação entra pelos campos próprios.
  .filter(([value]) => value !== "licitacao")
  .map(([value, label]) => ({ value: value as LeadOrigin, label }));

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
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
  /** `null` = o lead não é de licitação. */
  const [bid, setBid] = useState<Identidade | null>(null);
  const [recusa, setRecusa] = useState<ReturnType<typeof candidatosDoErro>>(null);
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
      setRecusa(null);
      setBid(null);
      setCustomFieldValues({});
    }
  }

  async function onSubmit(values: CreateLeadFormValues, distinctFrom?: string[]) {
    const falta = bid ? faltaNaIdentidade(bid) : null;
    setError(falta);
    setRecusa(null);
    if (falta) return;
    setSubmitting(true);
    try {
      const lead = await criar((chave) =>
        createLead(
          {
            bid: bid ? identidadeParaEnvio(bid) : undefined,
            distinctFrom,
            contactName: values.contactName || undefined,
            origin: values.origin as LeadOrigin,
            channelHandle: values.channelHandle,
            message: values.message || undefined,
            customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
          },
          chave,
        ),
      );
      onCreated(lead);
      handleOpenChange(false);
    } catch (err) {
      setRecusa(candidatosDoErro(err));
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o lead.");
    } finally {
      setSubmitting(false);
    }
  }

  const escrita = useEscritaBloqueada();

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {triggerLabel}
        </button>
      }
      title="Novo lead"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit((v) => onSubmit(v))}>
        <Grade>
          <Campo label="Nome do contato (opcional)" htmlFor="lead-contact-name" largura="metade">
            <Input id="lead-contact-name" {...register("contactName")} />
          </Campo>
          <Campo
            label="Origem"
            htmlFor="lead-origin"
            largura="curto"
            error={Boolean(errors.origin)}
            help={errors.origin?.message}
          >
            <select
              id="lead-origin"
              value={watch("origin")}
              onChange={(event) => setValue("origin", event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              {ORIGIN_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Campo>
          <Campo
            label="Canal / contato"
            htmlFor="lead-channel"
            largura="curto"
            error={Boolean(errors.channelHandle)}
            help={errors.channelHandle?.message}
          >
            <Input
              id="lead-channel"
              placeholder="Ex.: +55 11 9…, email@empresa.com"
              error={Boolean(errors.channelHandle)}
              {...register("channelHandle")}
            />
          </Campo>
          <Campo label="Mensagem (opcional)" htmlFor="lead-message" largura="inteiro">
            <Input id="lead-message" {...register("message")} />
          </Campo>
          <label
            className="flex items-center gap-2 font-sans text-xs text-text"
            data-largura="inteiro"
          >
            <input
              type="checkbox"
              checked={bid !== null}
              onChange={(event) => setBid(event.target.checked ? identidadeVazia() : null)}
            />
            Este lead é de uma licitação
          </label>
          {bid ? <CamposDaLicitacao valor={bid} aoMudar={setBid} /> : null}
          <CustomFieldsCreateFields
            entityType="lead"
            values={customFieldValues}
            onChange={(definitionId, value) =>
              setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
            }
          />
        </Grade>
        {error ? <InlineError message={error} /> : null}
        {recusa ? (
          <CandidatosDaLicitacao
            codigo={recusa.code}
            candidatos={recusa.candidates}
            saoOutras={() =>
              void handleSubmit((v) =>
                onSubmit(
                  v,
                  recusa.candidates.map((c) => c.bidId),
                ),
              )()
            }
          />
        ) : null}
        <Acoes rotulo="Criar lead" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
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
