import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, Dialog, Field, Input, Select } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  deactivateUser,
  redefinirSenha,
  previaDaRemocao,
  removeUser,
  setUserRole,
  type UserDto,
} from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";
import { Acoes } from "../../shared/Formulario.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Grupo } from "./PreviasSemVolta.js";

const NO_REASSIGNMENT = "__manter__";

/**
 * CMCRM-018 (QA F2, U-CRMA-18): Desativar/Remover/Redefinir senha são só-`org_admin` no
 * servidor (`OrgAdminGuard`) — até aqui os três botões ficavam ativos para qualquer membro
 * logado, inclusive Visualizador, que só descobria a recusa (403) depois do clique. Mesmo
 * `useShellData()` que `IntegrationGate.tsx` já usa para o mesmo tipo de decisão.
 */
export const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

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
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: {
  user: UserDto;
  users: UserDto[];
  onDone: () => void;
  /** CMCRM-049 (QA F4, reteste R3, 10/11/2026) — ver o comentário de `ResetPasswordButton`
   * acima: mesmo motivo, mesmo contorno. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const isControlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = isControlled ? openProp : internalOpen;
  const setOpen = isControlled ? (onOpenChangeProp ?? (() => {})) : setInternalOpen;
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

  const disabled = !podeAdministrar;
  const title = podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN;

  return (
    <>
      {isControlled ? null : (
        <Button
          type="button"
          variant="danger"
          disabled={disabled}
          title={title}
          onClick={() => setOpen(true)}
        >
          Desativar
        </Button>
      )}
      <Dialog
        title={`Desativar ${user.name}`}
        description="A sessão é revogada no provedor de identidade, a conta é desabilitada e o acesso é bloqueado imediatamente — inclusive para um token já emitido. É reversível."
        tamanho="curto"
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
          {error ? <InlineError message={error} /> : null}
          <Acoes
            rotulo="Desativar usuário"
            rotuloEnviando="Desativando…"
            enviando={submitting}
            onConfirmar={handleConfirm}
          />
        </div>
      </Dialog>
    </>
  );
}

/**
 * CMCRM-001: até aqui não existia caminho pela UI para promover alguém a Administrador da
 * Organização ou rebaixar um existente. Mesmo padrão simples e reversível de `MasterEmailButton`
 * (sem diálogo de confirmação) — o backend (`assertNotLastOrgAdmin`) recusa rebaixar o ÚLTIMO
 * org_admin ativo, e a mensagem de erro real já explica o porquê.
 */
/**
 * CMCRM-F4-011 (QA F4, 10/11/2026): agia no primeiro clique, sem confirmação — diferente de
 * Desativar/Remover/Redefinir senha, que já pedem (mesmo padrão de `ResetPasswordButton`
 * abaixo). Promover dá à conta acesso total à organização e rebaixar tira alçada de quem
 * talvez dependa dela — confirmação simples (citando o nome), não "digite REMOVER": a ação é
 * reversível (o botão troca de volta) e menos destrutiva que excluir a conta.
 */
export function SetRoleButton({
  user,
  onDone,
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: {
  user: UserDto;
  onDone: () => void;
  /** Controlado pelo menu da linha (`AcoesDoUsuario`): sem botão próprio. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isControlled = openProp !== undefined;
  const [internalConfirmando, setInternalConfirmando] = useState(false);
  const confirmando = isControlled ? openProp : internalConfirmando;
  const setConfirmando = isControlled ? (onOpenChangeProp ?? (() => {})) : setInternalConfirmando;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const targetRole = user.role === "org_admin" ? "member" : "org_admin";
  const acaoLabel = targetRole === "org_admin" ? "Promover a Administrador" : "Rebaixar a membro";

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await setUserRole(user.id, targetRole);
      setConfirmando(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível alterar a role.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {isControlled ? null : (
        <Button type="button" variant="secondary" onClick={() => setConfirmando(true)}>
          {acaoLabel}
        </Button>
      )}

      <Dialog open={confirmando} onOpenChange={setConfirmando} title={`${acaoLabel} ${user.name}?`}>
        <div className="flex flex-col gap-3">
          <p className="font-sans type-aux text-text-soft">
            {targetRole === "org_admin"
              ? `${user.name} passa a ter acesso total à organização, sem restrição de perfil.`
              : `${user.name} perde o acesso de Administrador da Organização e volta a valer o perfil de acesso dela.`}
          </p>
          {error ? <InlineError message={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmando(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={submitting} onClick={handleConfirm}>
              {submitting ? "Alterando…" : acaoLabel}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

/**
 * F4 do doc 17 — "Redefinir senha", a recuperação de senha deste produto.
 *
 * Quem perde a senha fala com quem administra, e sai daqui uma temporária com troca obrigatória.
 * Não é a escolha mais confortável possível: a confortável seria um "esqueci minha senha" por
 * e-mail, e ela não existe porque este produto não tem remetente de sistema — toda saída de
 * e-mail usa a caixa PESSOAL de um usuário. Ver a pendência registrada no doc 22.
 *
 * ## A senha aparece na tela, e é por isso que a tela avisa
 *
 * Ela existe uma vez só, no retorno da chamada: não é guardada em texto claro em lugar nenhum e
 * não há como pedi-la de novo. Mostrá-la é o único jeito de entregá-la, e o aviso ao lado é o que
 * transforma isso numa decisão consciente de quem administra em vez de um valor solto na tela.
 *
 * Confirmação antes de gerar porque a ação NÃO é neutra: ela derruba todas as sessões abertas da
 * pessoa e invalida a senha que ela talvez ainda tivesse. Um clique errado tira alguém do sistema
 * no meio do trabalho.
 */
export function ResetPasswordButton({
  user,
  onDone,
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: {
  user: UserDto;
  onDone: () => void;
  /**
   * CMCRM-049 (QA F4, reteste R3, 10/11/2026): quando informados, substituem o estado interno
   * — usado pelo menu "Ações" da linha (`AcoesDoUsuario.tsx`),
   * cujo item de menu PRECISA estar dentro do `DropdownMenu.Content` (para aparecer no menu),
   * enquanto o diálogo PRECISA sobreviver ao fechamento dele (`DropdownMenu.Content` desmonta
   * os próprios filhos ao fechar — abrir o diálogo como filho dali o desmontava antes de
   * aparecer, achado real desta rodada). Por isso o gatilho vira de fora: sem `open`/
   * `onOpenChange`, nada muda (botão próprio, estado próprio, exatamente como antes).
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const isControlled = openProp !== undefined;
  const [internalConfirmando, setInternalConfirmando] = useState(false);
  const confirmando = isControlled ? openProp : internalConfirmando;
  const setConfirmando = isControlled ? (onOpenChangeProp ?? (() => {})) : setInternalConfirmando;
  const [submitting, setSubmitting] = useState(false);
  const [senha, setSenha] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function gerar() {
    setSubmitting(true);
    setError(null);
    try {
      const resultado = await redefinirSenha(user.id);
      setSenha(resultado.temporaryPassword);
      setConfirmando(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível redefinir a senha.");
    } finally {
      setSubmitting(false);
    }
  }

  const disabled = !podeAdministrar;
  const title = podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN;

  return (
    <div className="flex flex-col items-end gap-1">
      {isControlled ? null : (
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          title={title}
          onClick={() => setConfirmando(true)}
        >
          Redefinir senha
        </Button>
      )}

      <Dialog
        open={confirmando}
        onOpenChange={setConfirmando}
        title={`Redefinir a senha de ${user.name}?`}
      >
        <div className="flex flex-col gap-3">
          <p className="font-sans type-aux text-text-soft">
            Uma senha temporária é gerada agora e {user.name} terá de escolher uma nova no próximo
            acesso. Ela vale por 24 horas e para uma única entrada. Todas as sessões abertas dessa
            conta são encerradas, e a senha anterior deixa de valer.
          </p>
          <p className="font-sans type-aux text-text-soft">
            A senha aparece uma única vez, aqui, para você repassar por um canal seguro — não há
            envio por e-mail e não é possível consultá-la depois.
          </p>
          {error ? <InlineError message={error} /> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmando(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={submitting} onClick={gerar}>
              {submitting ? "Gerando…" : "Gerar senha temporária"}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={senha !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setSenha(null);
        }}
        title="Senha temporária gerada"
      >
        <div className="flex flex-col gap-3">
          <p className="font-sans type-aux text-text-soft">
            Repasse esta senha a {user.name} ({user.email}) por um canal seguro. Ela vale para o
            próximo acesso e será trocada na entrada.
          </p>
          {/* `select-all` para a senha ser copiada com um clique e um Ctrl+C, sem seleção parcial
              — uma senha copiada pela metade é um chamado de suporte. */}
          <code className="select-all break-all rounded-lg border border-border bg-surface-muted px-3 py-2 font-mono text-xs text-text">
            {senha}
          </code>
          <p className="type-aux text-text-muted">
            Ao fechar esta janela, a senha não pode mais ser consultada.
          </p>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setSenha(null)}>
              Fechar
            </Button>
          </div>
        </div>
      </Dialog>

      {error && !confirmando ? <InlineError message={error} className="type-aux" /> : null}
    </div>
  );
}

export function RemoveUserDialog({
  user,
  users,
  onDone,
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: {
  user: UserDto;
  users: UserDto[];
  onDone: () => void;
  /** CMCRM-049 (QA F4, reteste R3, 10/11/2026) — ver o comentário de `ResetPasswordButton`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const isControlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = isControlled ? openProp : internalOpen;
  const setOpen = isControlled ? (onOpenChangeProp ?? (() => {})) : setInternalOpen;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reassignTo, setReassignTo] = useState(NO_REASSIGNMENT);
  const [confirmation, setConfirmation] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const canConfirm = confirmation.trim().toUpperCase() === "REMOVER";
  const previa = useAsyncData(
    async () => (open ? previaDaRemocao(user.id) : { podeFicar: [], recusa: null }),
    [open, user.id],
  );

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      const response = await removeUser(user.id, {
        ...(reassignTo !== NO_REASSIGNMENT ? { reassignToUserId: reassignTo } : {}),
      });
      const carteira = summarizeReassignment(response.reassigned);
      // Com volume, a troca do nome continua no servidor: não dizer "removido" antes do fim.
      setResult(
        response.textoJobId
          ? `A conta já não entra, mas a remoção não acabou: o nome ainda está sendo trocado nos textos. Acompanhe em Dados e retenção até aparecer como concluído. ${carteira}`
          : `Usuário removido. ${carteira}`,
      );
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover o usuário.");
    } finally {
      setSubmitting(false);
    }
  }

  const disabled = !podeAdministrar;
  const title = podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN;

  return (
    <>
      {isControlled ? null : (
        <Button
          type="button"
          variant="danger"
          disabled={disabled}
          title={title}
          onClick={() => setOpen(true)}
        >
          Remover
        </Button>
      )}
      <Dialog
        title={`Remover ${user.name}`}
        description="A conta é apagada do provedor de identidade e os dados pessoais deste usuário são substituídos por marcadores. O histórico de quem fez o quê é preservado. NÃO tem volta."
        tamanho="curto"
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
            <p className="type-body text-text">{result}</p>
            <Button type="button" onClick={() => setOpen(false)}>
              Fechar
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {previa.error ? (
              <InlineError message="Não foi possível conferir se há outro cadastro com o mesmo nome." />
            ) : null}
            {previa.data?.recusa ? <InlineError message={previa.data.recusa} /> : null}
            {previa.data?.podeFicar.length ? (
              <Grupo
                titulo="Pode continuar aparecendo"
                itens={previa.data.podeFicar.map((item) => ({ item, quantidade: null }))}
              />
            ) : null}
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
            {error ? <InlineError message={error} /> : null}
            <Acoes
              rotulo="Remover em definitivo"
              rotuloEnviando="Removendo…"
              enviando={submitting}
              desabilitado={!canConfirm || Boolean(previa.data?.recusa)}
              onConfirmar={handleConfirm}
            />
          </div>
        )}
      </Dialog>
    </>
  );
}
