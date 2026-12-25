import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { updateMeeting, type MeetingDto } from "../../api/meetings.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";

const schema = z.object({
  title: z.string().trim().min(1, "Informe o assunto."),
  scheduledAt: z.string().min(1, "Informe data e hora."),
  attendeeNames: z.string(),
});

type Valores = z.infer<typeof schema>;

/** ISO → valor de `datetime-local`, no fuso do navegador (o inverso do que a criação grava). */
export function paraCampoDeDataHora(iso: string): string {
  const d = new Date(iso);
  const n = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())}T${n(d.getHours())}:${n(d.getMinutes())}`;
}

interface Props {
  meeting: MeetingDto;
  onSaved: (meeting: MeetingDto) => void;
}

function Editar({ meeting, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [lidoEm, setLidoEm] = useState(meeting.updatedAt);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const escrita = useEscritaBloqueada();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, dirtyFields },
  } = useForm<Valores>({ resolver: zodResolver(schema) });

  function handleOpenChange(next: boolean) {
    if (next) {
      reset({
        title: meeting.title,
        scheduledAt: paraCampoDeDataHora(meeting.scheduledAt),
        attendeeNames: meeting.attendeeNames.join(", "),
      });
      setLidoEm(meeting.updatedAt);
      setError(null);
    }
    setOpen(next);
  }

  async function onSubmit(values: Valores) {
    setSubmitting(true);
    setError(null);
    try {
      const atualizada = await updateMeeting(meeting.id, {
        expectedUpdatedAt: lidoEm,
        ...(dirtyFields.title ? { title: values.title } : {}),
        ...(dirtyFields.scheduledAt
          ? { scheduledAt: new Date(values.scheduledAt).toISOString() }
          : {}),
        ...(dirtyFields.attendeeNames
          ? {
              attendeeNames: values.attendeeNames
                .split(",")
                .map((nome) => nome.trim())
                .filter(Boolean),
            }
          : {}),
      });
      setOpen(false);
      onSaved(atualizada);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a reunião.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Editar
        </button>
      }
      title="Editar reunião"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Assunto"
            htmlFor="edit-meeting-title"
            largura="metade"
            error={Boolean(errors.title)}
            help={errors.title?.message}
          >
            <Input id="edit-meeting-title" error={Boolean(errors.title)} {...register("title")} />
          </Campo>
          <Campo
            label="Data e hora"
            htmlFor="edit-meeting-scheduled-at"
            largura="metade"
            error={Boolean(errors.scheduledAt)}
            help={errors.scheduledAt?.message}
          >
            <Input
              id="edit-meeting-scheduled-at"
              type="datetime-local"
              error={Boolean(errors.scheduledAt)}
              {...register("scheduledAt")}
            />
          </Campo>
          <Campo
            label="Participantes (separados por vírgula)"
            htmlFor="edit-meeting-attendees"
            largura="inteiro"
          >
            <Input id="edit-meeting-attendees" {...register("attendeeNames")} />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar alterações" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/** Quem só lê não vê o gatilho (o servidor também recusa: `BusinessWriteGuard`). */
export function EditarReuniaoDialog(props: Props) {
  return (
    <ComEscrita>
      <Editar {...props} />
    </ComEscrita>
  );
}
