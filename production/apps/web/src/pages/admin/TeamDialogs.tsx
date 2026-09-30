import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  deleteTeam,
  setTeamActive,
  updateTeam,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";

const NO_MANAGER = "__sem_gestor__";

/** Fase 1 do doc 14: equipes ganharam renomear, trocar gestor, desativar e excluir. */
export function EditTeamDialog({
  team,
  users,
  onDone,
}: {
  team: TeamDto;
  users: UserDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description ?? "");
  const [managerUserId, setManagerUserId] = useState(team.managerUserId ?? NO_MANAGER);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const managerOptions = [
    { value: NO_MANAGER, label: "Sem gestor" },
    ...users
      .filter((u) => u.status === "ativo" || u.status === "convite-pendente")
      .map((u) => ({ value: u.id, label: u.name })),
  ];

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await updateTeam(team.id, {
        name: name.trim(),
        description: description.trim() ? description.trim() : null,
        managerUserId: managerUserId === NO_MANAGER ? null : managerUserId,
      });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a equipe.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Editar
        </Button>
      }
      title={`Editar ${team.name}`}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setName(team.name);
          setDescription(team.description ?? "");
          setManagerUserId(team.managerUserId ?? NO_MANAGER);
          setError(null);
        }
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Nome" htmlFor={`team-name-${team.id}`}>
          <Input
            id={`team-name-${team.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Descrição" htmlFor={`team-description-${team.id}`}>
          <Input
            id={`team-description-${team.id}`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label="Gestor" htmlFor={`team-manager-${team.id}`}>
          <Select
            id={`team-manager-${team.id}`}
            value={managerUserId}
            onValueChange={setManagerUserId}
            options={managerOptions}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button
          type="button"
          disabled={submitting || name.trim().length === 0}
          onClick={handleSubmit}
        >
          {submitting ? "Salvando…" : "Salvar equipe"}
        </Button>
      </div>
    </Dialog>
  );
}

export function TeamStateActions({ team, onDone }: { team: TeamDto; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          variant={team.isActive ? "danger" : "secondary"}
          disabled={busy}
          onClick={() =>
            run(() => setTeamActive(team.id, !team.isActive), "Não foi possível salvar a equipe.")
          }
        >
          {team.isActive ? "Desativar" : "Reativar"}
        </Button>
        <Button
          type="button"
          variant="danger"
          disabled={busy}
          onClick={() => run(() => deleteTeam(team.id), "Não foi possível remover a equipe.")}
        >
          Remover
        </Button>
      </div>
      {error ? <InlineError message={error} className="text-[11px]" /> : null}
    </div>
  );
}
