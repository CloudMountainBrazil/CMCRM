import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, Dialog, Field, Input, Select, Tabs } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  deleteTeam,
  setTeamActive,
  updateTeam,
  updateUserAssignment,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";
import { Users, UsersRound } from "lucide-react";
import { Acoes, Grade } from "../../shared/Formulario.js";

const NO_MANAGER = "__sem_gestor__";
const SELECIONE_MEMBRO = "__selecione_membro__";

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
      tamanho="curto"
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
      {/*
        U-CRMB-23 (QA F2, 08/11/2026, CMCRM-043): equipe não tinha gestão de membros — a
        única forma de tirar/pôr alguém numa equipe era `PATCH /users/:id/assignment` direto
        no banco. Reusa o MESMO endpoint que `EditUserAccessDialog.tsx` já chama para o
        usuário, aqui do lado da equipe.
      */}
      <Tabs
        ariaLabel={`Abas de edição da equipe ${team.name}`}
        items={[
          {
            value: "dados",
            label: "Dados",
            icon: <UsersRound />,
            content: (
              <div className="flex flex-col gap-4">
                <Grade>
                  <Field label="Nome" htmlFor={`team-name-${team.id}`} largura="inteiro">
                    <Input
                      id={`team-name-${team.id}`}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </Field>
                  <Field
                    label="Descrição"
                    htmlFor={`team-description-${team.id}`}
                    largura="inteiro"
                  >
                    <Input
                      id={`team-description-${team.id}`}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </Field>
                  <Field label="Gestor" htmlFor={`team-manager-${team.id}`} largura="inteiro">
                    <Select
                      id={`team-manager-${team.id}`}
                      value={managerUserId}
                      onValueChange={setManagerUserId}
                      options={managerOptions}
                    />
                  </Field>
                </Grade>
                {error ? <InlineError message={error} /> : null}
                <Acoes
                  rotulo="Salvar equipe"
                  enviando={submitting}
                  desabilitado={name.trim().length === 0}
                  onConfirmar={handleSubmit}
                />
              </div>
            ),
          },
          {
            value: "membros",
            label: "Membros",
            icon: <Users />,
            content: <TeamMembersPanel team={team} users={users} onDone={onDone} />,
          },
        ]}
      />
    </Dialog>
  );
}

/**
 * U-CRMB-23 (QA F2, 08/11/2026, CMCRM-043) — lista os membros lendo `users` por `teamId`
 * (sem endpoint próprio: o recorte já está no `users` que a página carregou). Adicionar/
 * remover é o MESMO `PATCH /users/:id/assignment` — só muda o `teamId`, nunca o perfil de
 * acesso da pessoa.
 */
function TeamMembersPanel({
  team,
  users,
  onDone,
}: {
  team: TeamDto;
  users: UserDto[];
  onDone: () => void;
}) {
  const { pedir, dialogo } = useConfirmacao();
  const [selectedUserId, setSelectedUserId] = useState(SELECIONE_MEMBRO);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const members = users.filter((u) => u.teamId === team.id);
  const candidatos = users.filter(
    (u) => u.teamId !== team.id && (u.status === "ativo" || u.status === "convite-pendente"),
  );

  async function mudarEquipe(userId: string, novoTeamId: string | null) {
    setBusyUserId(userId);
    setError(null);
    try {
      await updateUserAssignment(userId, { teamId: novoTeamId });
      setSelectedUserId(SELECIONE_MEMBRO);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a equipe.");
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        {members.length === 0 ? (
          <p className="font-sans type-aux text-text-muted">Nenhum membro nesta equipe.</p>
        ) : (
          members.map((member) => (
            <div
              key={member.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
            >
              <span className="font-sans type-aux text-text">{member.name}</span>
              <Button
                type="button"
                variant="secondary"
                disabled={busyUserId === member.id}
                onClick={() =>
                  pedir({
                    titulo: `Remover ${member.name} da equipe`,
                    texto: "A pessoa deixa de contar nesta equipe. Os registros dela não mudam.",
                    rotulo: "Remover",
                    acao: () => mudarEquipe(member.id, null),
                  })
                }
              >
                {busyUserId === member.id ? "Removendo…" : "Remover da equipe"}
              </Button>
            </div>
          ))
        )}
      </div>
      <div className="flex items-end gap-1.5">
        <Field label="Adicionar membro" htmlFor={`team-add-member-${team.id}`} className="flex-1">
          <Select
            id={`team-add-member-${team.id}`}
            value={selectedUserId}
            onValueChange={setSelectedUserId}
            options={[
              { value: SELECIONE_MEMBRO, label: "Selecione…" },
              ...candidatos.map((u) => ({ value: u.id, label: u.name })),
            ]}
          />
        </Field>
        <Button
          type="button"
          disabled={selectedUserId === SELECIONE_MEMBRO || busyUserId === selectedUserId}
          onClick={() => mudarEquipe(selectedUserId, team.id)}
        >
          Adicionar
        </Button>
      </div>
      {dialogo}
      {error ? <InlineError message={error} /> : null}
    </div>
  );
}

export function TeamStateActions({ team, onDone }: { team: TeamDto; onDone: () => void }) {
  const confirmacao = useConfirmacao();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060): "Remover equipe" executava no 1º clique, sem
   * confirmação — mesmo padrão de `RemoveUserDialog.tsx` (dialog real, Cancelar/Remover),
   * reaproveitado aqui.
   */
  const [confirmingRemove, setConfirmingRemove] = useState(false);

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

  async function handleRemove() {
    await run(() => deleteTeam(team.id), "Não foi possível remover a equipe.");
    setConfirmingRemove(false);
  }

  return (
    <div className="flex flex-col gap-1">
      {confirmacao.dialogo}
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          variant={team.isActive ? "danger" : "secondary"}
          disabled={busy}
          onClick={() =>
            confirmacao.pedir({
              titulo: `${team.isActive ? "Desativar" : "Reativar"} ${team.name}`,
              texto: team.isActive
                ? "A equipe deixa de ser oferecida. Membros e histórico ficam. Dá para reativar."
                : "A equipe volta a ser oferecida.",
              rotulo: team.isActive ? "Desativar" : "Reativar",
              acao: () =>
                run(
                  () => setTeamActive(team.id, !team.isActive),
                  "Não foi possível salvar a equipe.",
                ),
            })
          }
        >
          {team.isActive ? "Desativar" : "Reativar"}
        </Button>
        <Dialog
          trigger={
            <Button type="button" variant="danger" disabled={busy}>
              Remover
            </Button>
          }
          title={`Remover ${team.name}?`}
          description="A equipe é apagada. Só é possível remover uma equipe sem membros ativos . Com membros ativos, a remoção é recusada."
          open={confirmingRemove}
          onOpenChange={setConfirmingRemove}
        >
          <div className="flex flex-col gap-3">
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirmingRemove(false)}>
                Cancelar
              </Button>
              <Button type="button" variant="danger" disabled={busy} onClick={handleRemove}>
                {busy ? "Removendo…" : "Remover"}
              </Button>
            </div>
          </div>
        </Dialog>
      </div>
      {error ? <InlineError message={error} className="type-aux" /> : null}
    </div>
  );
}
