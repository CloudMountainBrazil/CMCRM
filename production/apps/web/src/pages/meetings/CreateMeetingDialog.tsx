import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";
import { listOpportunities, type OpportunityListItemDto } from "../../api/opportunities.js";
import { createMeeting, type MeetingDto } from "../../api/meetings.js";
import { Acoes, Campo, FormDialog, Grade, Input, Selecao } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const NONE = "";

const KIND_OPTIONS = [
  { value: "externa", label: "Externa" },
  { value: "interna", label: "Interna" },
];

const createMeetingSchema = z.object({
  title: z.string().min(1, "Informe o título."),
  kind: z.string().min(1),
  scheduledAt: z.string().min(1, "Informe data e hora."),
  attendeeNames: z.string().optional(),
  companyId: z.string().optional(),
  opportunityId: z.string().optional(),
});

type CreateMeetingFormValues = z.infer<typeof createMeetingSchema>;

export interface CreateMeetingDialogProps {
  /** Rótulo do gatilho. O estado vazio da lista reusa este mesmo diálogo com outro rótulo. */
  triggerLabel?: string;
  onCreated: (meeting: MeetingDto) => void;
}

/**
 * "+ Reunião" real (Fase 6, doc 10 §3) — criação real via `POST /meetings`, mesmo padrão de
 * `CreateTaskDialog` (Fase 4). Participantes como texto livre separado por vírgula (mesmo
 * shape `attendeeNames: string[]` da tabela, sem FK para `users`/`people` — o protótipo já
 * usava nomes livres em `Meeting.attendeeNames`, não uma lista de ids).
 */
function CreateMeetingDialogInterno({
  onCreated,
  triggerLabel = "+ Reunião",
}: CreateMeetingDialogProps) {
  const podeEscrever = usePodeEscrever();
  const [open, setOpen] = useState(false);
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companies, setCompanies] = useState<CompanyListItemDto[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityListItemDto[]>([]);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateMeetingFormValues>({
    resolver: zodResolver(createMeetingSchema),
    defaultValues: {
      title: "",
      kind: "externa",
      scheduledAt: "",
      attendeeNames: "",
      companyId: NONE,
      opportunityId: NONE,
    },
  });

  useEffect(() => {
    if (!open) return;
    listCompanies().then(setCompanies);
    listOpportunities().then(setOpportunities);
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateMeetingFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const meeting = await criar((chave) =>
        createMeeting(
          {
            title: values.title,
            kind: values.kind as "interna" | "externa",
            scheduledAt: new Date(values.scheduledAt).toISOString(),
            attendeeNames: values.attendeeNames
              ? values.attendeeNames
                  .split(",")
                  .map((name) => name.trim())
                  .filter(Boolean)
              : undefined,
            companyId: values.companyId || undefined,
            opportunityId: values.opportunityId || undefined,
          },
          chave,
        ),
      );
      onCreated(meeting);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a reunião.");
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
        <Button
          type="button"
          variant="primary"
          disabled={escrita.desabilitado}
          title={escrita.dica}
        >
          {triggerLabel}
        </Button>
      }
      title="Nova reunião"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Título"
            htmlFor="meeting-title"
            largura="metade"
            error={Boolean(errors.title)}
            help={errors.title?.message}
          >
            <Input id="meeting-title" error={Boolean(errors.title)} {...register("title")} />
          </Campo>
          <Campo label="Tipo" htmlFor="meeting-kind" largura="curto">
            <Selecao
              id="meeting-kind"
              value={watch("kind")}
              onValueChange={(value) => setValue("kind", value)}
              options={KIND_OPTIONS}
            />
          </Campo>
          <Campo
            label="Data e hora"
            htmlFor="meeting-scheduled-at"
            largura="curto"
            error={Boolean(errors.scheduledAt)}
            help={errors.scheduledAt?.message}
          >
            <Input
              id="meeting-scheduled-at"
              type="datetime-local"
              error={Boolean(errors.scheduledAt)}
              {...register("scheduledAt")}
            />
          </Campo>
          <Campo
            label="Participantes (opcional, separados por vírgula)"
            htmlFor="meeting-attendees"
            largura="inteiro"
          >
            <Input id="meeting-attendees" {...register("attendeeNames")} />
          </Campo>
          <Campo label="Empresa (opcional)" htmlFor="meeting-company">
            <Selecao
              id="meeting-company"
              value={watch("companyId")}
              onValueChange={(value) => setValue("companyId", value)}
              options={[
                { value: NONE, label: "Nenhuma" },
                ...companies.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </Campo>
          <Campo label="Oportunidade (opcional)" htmlFor="meeting-opportunity">
            <Selecao
              id="meeting-opportunity"
              value={watch("opportunityId")}
              onValueChange={(value) => setValue("opportunityId", value)}
              options={[
                { value: NONE, label: "Nenhuma" },
                ...opportunities.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar reunião" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateMeetingDialog(props: ComponentProps<typeof CreateMeetingDialogInterno>) {
  return (
    <ComEscrita>
      <CreateMeetingDialogInterno {...props} />
    </ComEscrita>
  );
}
