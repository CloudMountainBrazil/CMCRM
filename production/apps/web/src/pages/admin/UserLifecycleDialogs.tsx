import { useState } from "react";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  deactivateUser,
  reactivateUser,
  removeUser,
  setMasterEmail,
  type UserDto,
} from "../../api/users-teams.js";

const NO_REASSIGNMENT = "__manter__";

/**
 * Fase 1 do doc 14 — ciclo de vida de usuário na interface. Desativar e remover são as duas
 * ações mais destrutivas da Administração, então as duas telas seguem a mesma disciplina:
 * dizem em texto o que vai acontecer de fato (sessão revogada, conta desabilitada/apagada,
 * carteira transferida) antes do botão, e nunca escondem a diferença entre reversível e
 * irreversível.
 */
function reassignmentOptions(users: UserDto[], excludeUserId: string) {
  return [
    { value: NO_REASSIGNMENT, label: "Manter como está (transferir depois)" },
    ...users
      .filter(
        (u) => u.id !== excludeUserId && (u.status === "ativo" || u.status === "convite-pendente"),
      )
      .map((u) => ({ value: u.id, label: `${u.name} (${u.email})` })),
  ];
}

function summarizeReassignment(reassigned: Record<string, number> | null): string | null {
  if (!reassigned) return null;
  const moved = Object.entries(reassigned).filter(([, count]) => count > 0);
  if (moved.length === 0) return "Nenhum registro precisou ser transferido.";
  const LABELS: Record<string, string> = {
    companies: "empresas",
    people: "pessoas",
    opportunities: "oportunidades",
    opportunitiesPresales: "oportunidades (pré-vendas)",
    leads: "leads",
    tasks: "tarefas",
    communications: "comunicações",
    teamsManaged: "equipes geridas",
  };
  return moved.map(([key, count]) => `${count} ${LABELS[key] ?? key}`).join(", ");
}

export function DeactivateUserDialog({
  user,
  users,
  onDone,
}: {
  user: UserDto;
  users: UserDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reassignTo, setReassignTo] = useState(NO_REASSIGNMENT);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await deactivateUser(user.id, {
        ...(reassignTo !== NO_REASSIGNMENT ? { reassignToUserId: reassignTo } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível desativar o usuário.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Desativar
        </Button>
      }
      title={`Desativar ${user.name}`}
      description="A sessão é revogada no provedor de identidade, a conta é desabilitada e o acesso é bloqueado imediatamente — inclusive para um token já emitido. É reversível."
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Transferir a carteira para" htmlFor="deactivate-reassign">
          <Select
            id="deactivate-reassign"
            value={reassignTo}
            onValueChange={setReassignTo}
            options={reassignmentOptions(users, user.id)}
          />
        </Field>
        <Field
          label="Motivo (opcional)"
          htmlFor="deactivate-reason"
          help="Fica registrado na trilha de auditoria."
        >
          <Input
            id="deactivate-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button type="button" disabled={submitting} onClick={handleConfirm}>
          {submitting ? "Desativando…" : "Desativar usuário"}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Fase 9 do doc 14 (D32) — só aparece para quem já é Administrador da Organização e ainda não
 * é o mestre: o backend recusa (400) qualquer outro alvo, então nem oferecer a ação evita um
 * erro previsível. Ação simples e direta (sem diálogo de confirmação) porque é reversível —
 * designar outro mestre desliga este automaticamente, não existe estado destrutivo aqui.
 */
export function MasterEmailButton({ user, onDone }: { user: UserDto; onDone: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setSubmitting(true);
    setError(null);
    try {
      await setMasterEmail(user.id);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível definir o e-mail mestre.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" variant="secondary" disabled={submitting} onClick={handleClick}>
        {submitting ? "Definindo…" : "Definir como e-mail mestre"}
      </Button>
      {error ? <span className="font-sans text-[11px] text-danger">{error}</span> : null}
    </div>
  );
}

export function ReactivateUserButton({ user, onDone }: { user: UserDto; onDone: () => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setSubmitting(true);
    setError(null);
    try {
      await reactivateUser(user.id);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível reativar.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" variant="secondary" disabled={submitting} onClick={handleClick}>
        {submitting ? "Reativando…" : "Reativar"}
      </Button>
      {error ? <span className="font-sans text-[11px] text-danger">{error}</span> : null}
    </div>
  );
}

export function RemoveUserDialog({
  user,
  users,
  onDone,
}: {
  user: UserDto;
  users: UserDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reassignTo, setReassignTo] = useState(NO_REASSIGNMENT);
  const [confirmation, setConfirmation] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const canConfirm = confirmation.trim().toUpperCase() === "REMOVER";

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      const response = await removeUser(user.id, {
        ...(reassignTo !== NO_REASSIGNMENT ? { reassignToUserId: reassignTo } : {}),
      });
      setResult(summarizeReassignment(response.reassigned));
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover o usuário.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Remover
        </Button>
      }
      title={`Remover ${user.name}`}
      description="A conta é apagada do provedor de identidade e os dados pessoais deste usuário são substituídos por marcadores. O histórico de quem fez o quê é preservado. NÃO tem volta."
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setError(null);
          setResult(null);
          setConfirmation("");
        }
      }}
    >
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="font-sans text-[13px] text-text">Usuário removido. {result}</p>
          <Button type="button" onClick={() => setOpen(false)}>
            Fechar
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label="Transferir a carteira para" htmlFor="remove-reassign">
            <Select
              id="remove-reassign"
              value={reassignTo}
              onValueChange={setReassignTo}
              options={reassignmentOptions(users, user.id)}
            />
          </Field>
          <Field
            label="Digite REMOVER para confirmar"
            htmlFor="remove-confirmation"
            help="Confirmação explícita porque a ação é irreversível."
          >
            <Input
              id="remove-confirmation"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </Field>
          {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
          <Button type="button" disabled={submitting || !canConfirm} onClick={handleConfirm}>
            {submitting ? "Removendo…" : "Remover em definitivo"}
          </Button>
        </div>
      )}
    </Dialog>
  );
}
