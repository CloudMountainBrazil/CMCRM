import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { updateOrganizationName } from "../../api/organizations.js";
import { Button, Field, Input, SectionCard } from "./ui.js";

/** Mesmo teto do backend (`ORGANIZATION_NAME_MAX_LENGTH`). */
const ORGANIZATION_NAME_MAX_LENGTH = 120;

/** Renomear a organização (07/12/2026): campo editável só para o Administrador da Organização. */
export function OrganizationNameCard({
  name,
  canEdit,
  onSaved,
}: {
  name: string;
  canEdit: boolean;
  /** Recebe o nome já gravado, para a tela refletir a mudança sem recarregar. */
  onSaved: (name: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleSave() {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      setFeedback("Informe o nome da organização.");
      return;
    }
    if (trimmed.length > ORGANIZATION_NAME_MAX_LENGTH) {
      setFeedback(
        `O nome da organização pode ter no máximo ${ORGANIZATION_NAME_MAX_LENGTH} caracteres.`,
      );
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await updateOrganizationName({ name: trimmed });
      setDraft(saved.name);
      onSaved(saved.name);
      setFeedback("Nome salvo.");
    } catch (err) {
      setFeedback(
        err instanceof ApiError ? err.message : "Não foi possível salvar o nome da organização.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard bodyClassName="formulario flex flex-col gap-2">
      <h4 className="font-sans text-xs font-semibold text-text">Nome da organização</h4>
      {canEdit ? (
        <>
          <Field label="Nome da organização" htmlFor="organization-name">
            <Input
              id="organization-name"
              value={draft}
              maxLength={ORGANIZATION_NAME_MAX_LENGTH}
              onChange={(event) => setDraft(event.target.value)}
              data-testid="organization-name-input"
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button
              className="self-start"
              onClick={() => void handleSave()}
              disabled={saving}
              data-testid="organization-name-save"
            >
              {saving ? "Salvando..." : "Salvar nome"}
            </Button>
            {feedback ? (
              <span className="font-sans type-aux text-text-soft" role="status">
                {feedback}
              </span>
            ) : null}
          </div>
          <p className="font-sans type-aux text-text-muted">
            Só o nome de exibição muda; o identificador técnico (slug) continua o mesmo. Cada
            mudança fica registrada na trilha de auditoria.
          </p>
        </>
      ) : (
        <p className="font-sans text-sm text-text" data-testid="organization-name-readonly">
          {name}
        </p>
      )}
    </SectionCard>
  );
}
