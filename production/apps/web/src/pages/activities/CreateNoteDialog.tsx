import { useState, type FormEvent } from "react";
import { createActivity } from "../../api/activities.js";
import { ApiError } from "../../api/client.js";
import { Acoes, Campo, FormDialog, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { CompanySearchField } from "../opportunities/CompanySearchField.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

export interface CreateNoteDialogProps {
  onFechar: () => void;
  onCreated: (companyId: string) => void;
}

/**
 * "Nota" do menu "Criar": uma atividade do tipo nota. A empresa é obrigatória na tela porque
 * só as fichas mostram atividades; nota sem vínculo não apareceria em lugar nenhum.
 */
export function CreateNoteDialog({ onFechar, onCreated }: CreateNoteDialogProps) {
  const criar = useChaveDeCriacao();
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    if (!subject.trim()) {
      setError("Escreva o assunto da nota.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await criar((chave) =>
        createActivity(
          {
            kind: "nota",
            subject: subject.trim(),
            notes: notes.trim() || undefined,
            companyId,
          },
          chave,
        ),
      );
      onCreated(companyId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível registrar a nota.");
      setSubmitting(false);
    }
  }

  return (
    <FormDialog title="Nova nota" open onOpenChange={(aberto) => !aberto && onFechar()}>
      <form className="flex flex-col gap-4" noValidate onSubmit={(event) => void onSubmit(event)}>
        <Campo label="Empresa" htmlFor="nota-empresa">
          <CompanySearchField
            id="nota-empresa"
            placeholder="Buscar empresa pelo nome…"
            onSelect={(company) => setCompanyId(company.id)}
          />
        </Campo>
        <Campo label="Assunto" htmlFor="nota-assunto">
          <Input
            id="nota-assunto"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </Campo>
        <Campo label="Nota (opcional)" htmlFor="nota-texto">
          <textarea
            id="nota-texto"
            rows={4}
            className="border-border-strong bg-surface text-text"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </Campo>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Registrar nota" rotuloEnviando="Registrando…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}
