import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { createTeam } from "../../api/users-teams.js";
import { Acoes } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const teamSchema = z.object({ name: z.string().min(1, "Informe o nome da equipe.") });

export function CreateTeamDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.infer<typeof teamSchema>>({
    resolver: zodResolver(teamSchema),
    defaultValues: { name: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: z.infer<typeof teamSchema>) {
    setSubmitting(true);
    setError(null);
    try {
      await criar((chave) => createTeam({ name: values.name }, chave));
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a equipe.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          + Equipe
        </Button>
      }
      title="Nova equipe"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="team-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="team-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar equipe" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </Dialog>
  );
}
