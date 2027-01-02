import { useState, type FormEvent } from "react";
import {
  changeTeamMembers,
  createTeamGroup,
  type TeamGroupDto,
  type TeamPersonDto,
} from "../../api/team-inbox.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { mensagemDeAcao } from "../../shared/mensagens.js";
import { action, control } from "./team-ui.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

function PeoplePicker({
  people,
  chosen,
  onChange,
  legend,
}: {
  people: TeamPersonDto[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  legend: string;
}) {
  return (
    <fieldset className="flex max-h-56 flex-col overflow-y-auto">
      <legend className="text-sm font-semibold">{legend}</legend>
      {people.map((person) => (
        <label key={person.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={chosen.includes(person.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...chosen, person.id]
                  : chosen.filter((id) => id !== person.id),
              )
            }
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">{person.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function NewGroupForm({
  people,
  onDone,
}: {
  people: TeamPersonDto[];
  onDone: (groupId?: string) => void;
}) {
  const criar = useChaveDeCriacao();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const license = useEscritaBloqueada();
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const group = await criar((chave) => createTeamGroup(name.trim(), chosen, chave));
      onDone(group.id);
    } catch (err) {
      setError(mensagemDeAcao(err, "criar o grupo"));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="flex min-w-0 flex-col gap-3">
      <h2 className="font-semibold">Novo grupo</h2>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Nome do grupo
        <input
          className={control}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <PeoplePicker
        people={people.filter((p) => p.active)}
        chosen={chosen}
        onChange={setChosen}
        legend="Participantes"
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={action}
          disabled={busy || license.desabilitado || !name.trim() || !chosen.length}
        >
          {busy ? "Criando…" : "Criar grupo"}
        </button>
        <button type="button" className={control} onClick={() => onDone()}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Quem está no grupo. O dono entra e tira gente; os demais só saem. */
export function GroupMembers({
  group,
  people,
  me,
  canWrite,
  onChanged,
}: {
  group: TeamGroupDto;
  people: TeamPersonDto[];
  me: string;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const outside = people.filter((p) => p.active && !group.members.some((m) => m.id === p.id));
  async function change(input: { add?: string[]; remove?: string[] }) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await changeTeamMembers(group.id, input);
      setChosen([]);
      onChanged();
    } catch (err) {
      setError(mensagemDeAcao(err, "mudar os participantes"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-xl border border-border px-3">
      <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">
        Participantes ({group.members.length})
      </summary>
      <ul className="flex flex-col gap-1">
        {group.members.map((member) => (
          <li key={member.id} className="flex min-h-11 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {member.id === me ? "Você" : member.name}
              {member.active ? "" : " (desativado)"}
            </span>
            {canWrite && group.canManage && member.id !== me && (
              <button
                type="button"
                className={control}
                disabled={busy}
                aria-label={`Remover ${member.name}`}
                onClick={() => void change({ remove: [member.id] })}
              >
                Remover
              </button>
            )}
          </li>
        ))}
      </ul>
      {canWrite && (
        <div className="flex flex-col gap-2 py-3">
          {group.canManage && outside.length > 0 && (
            <>
              <PeoplePicker
                people={outside}
                chosen={chosen}
                onChange={setChosen}
                legend="Adicionar (lê só as mensagens a partir da entrada)"
              />
              <button
                type="button"
                className={`${control} self-start`}
                disabled={busy || !chosen.length}
                onClick={() => void change({ add: chosen })}
              >
                Adicionar ao grupo
              </button>
            </>
          )}
          <button
            type="button"
            className={`${control} self-start`}
            disabled={busy}
            onClick={() => void change({ remove: [me] })}
          >
            Sair do grupo
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="pb-2 text-sm text-danger">
          {error}
        </p>
      )}
    </details>
  );
}
