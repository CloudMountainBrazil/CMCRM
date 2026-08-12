import { useState } from "react";
import { Button, Checkbox, Dialog, Field, Input } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  createPermissionProfile,
  deletePermissionProfile,
  updatePermissionProfile,
  type CapabilityDto,
  type PermissionProfileDto,
} from "../../api/users-teams.js";

/**
 * Fase 1 do doc 14 — a matriz de permissões deixou de ser texto descritivo e virou a lista
 * real de capacidades que os guards do backend consultam. Cada linha aqui corresponde a uma
 * chave que provoca 403 de verdade quando desmarcada; o catálogo vem da API
 * (`GET /permission-profiles/capabilities`), nunca de uma cópia no front — se um dia uma
 * capacidade for adicionada ou removida no backend, esta tela acompanha sozinha.
 */
function CapabilityMatrix({
  capabilities,
  selected,
  onToggle,
  idPrefix,
}: {
  capabilities: CapabilityDto[];
  selected: string[];
  onToggle: (key: string, checked: boolean) => void;
  idPrefix: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {capabilities.map((capability) => (
        // O `Checkbox` do design system já renderiza o próprio `<label htmlFor>` (a área
        // clicável do controle), então a descrição fica num `<div>` — envolver tudo num
        // segundo `<label>` produziria label aninhado, que é HTML inválido e deixa o alvo de
        // clique ambíguo (achado real: quebrou o e2e desta fase antes de ser corrigido).
        <div
          key={capability.key}
          className="flex items-start gap-2.5 rounded-ds border border-border p-2.5"
        >
          <Checkbox
            id={`${idPrefix}-${capability.key}`}
            checked={selected.includes(capability.key)}
            onChange={(event) => onToggle(capability.key, event.target.checked)}
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-sans text-[13px] font-medium text-text">{capability.label}</span>
            <span className="font-sans text-[11px] uppercase tracking-wide text-text-muted">
              {capability.category}
            </span>
            <span className="font-sans text-xs text-text-soft">{capability.description}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function CreateProfileDialog({
  capabilities,
  onDone,
}: {
  capabilities: CapabilityDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [jobRole, setJobRole] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName("");
    setJobRole("");
    setSelected([]);
    setError(null);
  }

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await createPermissionProfile({
        name: name.trim(),
        ...(jobRole.trim() ? { jobRole: jobRole.trim() } : {}),
        capabilities: selected,
      });
      setOpen(false);
      reset();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  // `max-h`/`overflow-y-auto` no diálogo: a matriz cresce com o catálogo de capacidades e,
  // sem rolagem, o botão de confirmar sai da viewport em telas baixas — o diálogo fica sem
  // saída. Achado real desta fase: o e2e travou exatamente nisso antes da correção.
  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          + Novo perfil
        </Button>
      }
      title="Novo perfil de acesso"
      description="Marque só o que este perfil pode fazer. O que ficar desmarcado é recusado pelo backend com 403 real, não apenas escondido na tela."
      className="max-h-[85vh] overflow-y-auto"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Nome" htmlFor="profile-name">
          <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Cargo sugerido (opcional)" htmlFor="profile-job-role">
          <Input
            id="profile-job-role"
            value={jobRole}
            onChange={(event) => setJobRole(event.target.value)}
          />
        </Field>
        <CapabilityMatrix
          idPrefix="create-profile"
          capabilities={capabilities}
          selected={selected}
          onToggle={(key, checked) =>
            setSelected((current) =>
              checked ? [...current, key] : current.filter((c) => c !== key),
            )
          }
        />
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button
          type="button"
          disabled={submitting || name.trim().length < 2}
          onClick={handleSubmit}
        >
          {submitting ? "Criando…" : "Criar perfil"}
        </Button>
      </div>
    </Dialog>
  );
}

export function EditProfileDialog({
  profile,
  capabilities,
  onDone,
}: {
  profile: PermissionProfileDto;
  capabilities: CapabilityDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(profile.name);
  const [selected, setSelected] = useState<string[]>(profile.capabilities);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await updatePermissionProfile(profile.id, { name: name.trim(), capabilities: selected });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Editar permissões
        </Button>
      }
      title={`Editar ${profile.name}`}
      className="max-h-[85vh] overflow-y-auto"
      description={
        profile.isSystem
          ? "Perfil que nasce com a organização: as permissões são editáveis, o identificador interno e a exclusão não."
          : "Perfil criado por esta organização."
      }
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setName(profile.name);
          setSelected(profile.capabilities);
          setError(null);
        }
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Nome" htmlFor={`edit-profile-name-${profile.id}`}>
          <Input
            id={`edit-profile-name-${profile.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <CapabilityMatrix
          idPrefix={`edit-profile-${profile.id}`}
          capabilities={capabilities}
          selected={selected}
          onToggle={(key, checked) =>
            setSelected((current) =>
              checked ? [...current, key] : current.filter((c) => c !== key),
            )
          }
        />
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button type="button" disabled={submitting} onClick={handleSubmit}>
          {submitting ? "Salvando…" : "Salvar permissões"}
        </Button>
      </div>
    </Dialog>
  );
}

export function DeleteProfileButton({
  profile,
  onDone,
}: {
  profile: PermissionProfileDto;
  onDone: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setSubmitting(true);
    setError(null);
    try {
      await deletePermissionProfile(profile.id);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível excluir o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="secondary" disabled={submitting} onClick={handleClick}>
        {submitting ? "Excluindo…" : "Excluir perfil"}
      </Button>
      {error ? <span className="font-sans text-[11px] text-danger">{error}</span> : null}
    </div>
  );
}
