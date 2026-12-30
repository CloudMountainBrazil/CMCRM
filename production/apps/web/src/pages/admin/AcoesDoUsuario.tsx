import { ConfirmarDialog } from "../../shared/ConfirmarDialog.js";
import { useState } from "react";
import { InlineError } from "../../shared/InlineError.js";
import { ApiError } from "../../api/client.js";
import {
  enviarConvite,
  reactivateUser,
  setMasterEmail,
  type PermissionProfileDto,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";
import { AbrirCmiam, paginaDoCmiam } from "./AbrirCmiam.js";
import { EditUserAccessDialog } from "./EditUserAccessDialog.js";
import { LiberacaoDialog } from "./LiberacaoDialog.js";
import { Button, RowActionsMenu, RowActionsMenuItem } from "./ui.js";
import {
  DeactivateUserDialog,
  MOTIVO_SOMENTE_ORG_ADMIN,
  RemoveUserDialog,
  ResetPasswordButton,
  SetRoleButton,
} from "./UserLifecycleDialogs.js";

type Dialogo = "editar" | "funcao" | "senha" | "desativar" | "remover" | "liberar";

interface Item {
  rotulo: string;
  acao: () => void;
  disabled?: boolean;
  title?: string;
  variant?: "danger";
  className?: string;
}

interface Contexto {
  user: UserDto;
  gerido: boolean;
  /** Conta vinculada: é desativada, removida e reativada no CMIaM; a sem vínculo, aqui (CRM-L14). */
  noCmiam: boolean;
  podeAdministrar: boolean;
  /** CMIaM no ar: a liberação temporária não vale, e a ação nem começa. */
  liberacaoIndisponivel: boolean;
  abrir: (dialogo: Dialogo) => void;
  definirMestre: () => void;
  reativar: () => void;
  convidar: () => void;
  executando: boolean;
}

/** Trava das ações que o servidor só aceita do Administrador da Organização. */
function soAdmin(podeAdministrar: boolean) {
  return {
    disabled: !podeAdministrar,
    title: podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN,
  };
}

/** Itens de quem está ativo ou com convite pendente, fora os de desligamento. */
function itensDeAcesso(c: Contexto): Item[] {
  const { user } = c;
  const itens: Item[] = [];
  if (!c.gerido) {
    itens.push({
      rotulo: "Editar acesso",
      acao: () => c.abrir("editar"),
      className: "sm:hidden",
      ...soAdmin(c.podeAdministrar),
    });
  }
  if (user.role === "org_admin" && !user.isMasterEmail) {
    itens.push({
      rotulo: "Definir como e-mail mestre",
      acao: c.definirMestre,
      disabled: c.executando,
    });
  }
  if (c.gerido) return itens;
  if (!user.isMasterEmail) {
    const rotulo = user.role === "org_admin" ? "Rebaixar a membro" : "Promover a Administrador";
    itens.push({ rotulo, acao: () => c.abrir("funcao") });
  }
  if (user.status === "convite-pendente") {
    itens.push({
      rotulo: "Enviar convite por e-mail",
      acao: c.convidar,
      ...soAdmin(c.podeAdministrar),
      ...(c.executando ? { disabled: true } : {}),
    });
  }
  itens.push({
    rotulo: "Redefinir senha",
    acao: () => c.abrir("senha"),
    ...soAdmin(c.podeAdministrar),
  });
  return itens;
}

function itensDoMenu(c: Contexto): Item[] {
  const inativo = c.user.status === "inativo";
  const itens = inativo ? [] : itensDeAcesso(c);
  if (c.noCmiam) {
    if (!inativo) {
      itens.push({
        rotulo: c.liberacaoIndisponivel
          ? "Liberar acesso temporário (só com o CMIaM fora do ar)"
          : "Liberar acesso temporário",
        acao: () => c.abrir("liberar"),
        ...soAdmin(c.podeAdministrar),
        ...(c.liberacaoIndisponivel ? { disabled: true } : {}),
      });
    }
    return itens;
  }
  const perigo = { ...soAdmin(c.podeAdministrar), variant: "danger" as const };
  itens.push(
    inativo
      ? { rotulo: "Reativar", acao: c.reativar, disabled: c.executando }
      : { rotulo: "Desativar", acao: () => c.abrir("desativar"), ...perigo },
    { rotulo: "Remover", acao: () => c.abrir("remover"), ...perigo },
  );
  return itens;
}

interface Props {
  user: UserDto;
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  onDone: () => void;
}

/** Os diálogos da linha, todos controlados de fora do menu. */
function DialogosDoUsuario({
  user,
  users,
  teams,
  accessProfiles,
  onDone,
  gerido,
  noCmiam,
  active,
  setActive,
}: Props & {
  gerido: boolean;
  noCmiam: boolean;
  active: Dialogo | null;
  setActive: (dialogo: Dialogo | null) => void;
}) {
  const controle = (dialogo: Dialogo) => ({
    open: active === dialogo,
    onOpenChange: (open: boolean) => setActive(open ? dialogo : null),
  });
  const inativo = user.status === "inativo";

  return (
    <>
      {active === "liberar" ? (
        <LiberacaoDialog
          userId={user.id}
          nome={user.name}
          alvoAdmin={user.role === "org_admin"}
          onFechar={() => setActive(null)}
        />
      ) : null}
      {gerido || inativo ? null : (
        <>
          <EditUserAccessDialog
            user={user}
            teams={teams}
            profiles={accessProfiles}
            onDone={onDone}
            {...controle("editar")}
          />
          {user.isMasterEmail ? null : (
            <SetRoleButton user={user} onDone={onDone} {...controle("funcao")} />
          )}
          <ResetPasswordButton user={user} onDone={onDone} {...controle("senha")} />
        </>
      )}
      {noCmiam || inativo ? null : (
        <DeactivateUserDialog
          user={user}
          users={users}
          onDone={onDone}
          {...controle("desativar")}
        />
      )}
      {noCmiam ? null : (
        <RemoveUserDialog user={user} users={users} onDone={onDone} {...controle("remover")} />
      )}
    </>
  );
}

/**
 * Ações da linha de usuário: uma visível ("Editar acesso", ou "Abrir o CMIaM" quando a conta é
 * gerida lá) e o resto no menu "⋯". Os diálogos ficam FORA do menu e são controlados por `active`:
 * o conteúdo do menu é desmontado quando ele fecha, e um diálogo filho dali sumiria junto. Pelo
 * mesmo motivo, as ações sem diálogo (e-mail mestre, reativar) têm o erro guardado aqui.
 *
 * Abaixo de `sm`, "Editar acesso" passa para o menu: o botão era cortado em 390 px (CMCRM-049).
 */
export function AcoesDoUsuario({
  cmiamUrl,
  liberacaoIndisponivel = false,
  ...props
}: Props & {
  liberacaoIndisponivel?: boolean;
  /** Não nulo = identidade no CMIaM: as ações que o servidor recusa (409) nem aparecem. */
  cmiamUrl: string | null;
}) {
  const { user, onDone } = props;
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const [active, setActive] = useState<Dialogo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [executando, setExecutando] = useState(false);
  const [perguntar, setPerguntar] = useState<"mestre" | "reativar" | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  if (user.status === "removido") {
    return <span className="type-aux text-text-muted">—</span>;
  }

  const gerido = cmiamUrl !== null;
  const noCmiam = gerido && user.linkedToCmiam !== false;

  async function executar(acao: () => Promise<unknown>, falha: string) {
    setExecutando(true);
    setErro(null);
    try {
      await acao();
      onDone();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : falha);
    } finally {
      setExecutando(false);
    }
  }

  const itens = itensDoMenu({
    user,
    gerido,
    noCmiam,
    podeAdministrar,
    liberacaoIndisponivel,
    executando,
    abrir: setActive,
    definirMestre: () => setPerguntar("mestre"),
    reativar: () => setPerguntar("reativar"),
    convidar: () => {
      setAviso(null);
      void executar(async () => {
        const { enviadoPara } = await enviarConvite(user.id);
        setAviso(`Convite enviado para ${enviadoPara}.`);
      }, "O convite não saiu.");
    },
  });

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
        {noCmiam ? (
          <AbrirCmiam
            url={paginaDoCmiam(cmiamUrl!, "pessoas", user.cmiamExternalId)}
            nome={user.name}
            compacto
          />
        ) : null}
        {/* O `inline-flex` do botão vence um `hidden` por classe: quem esconde é o invólucro. */}
        {gerido || user.status === "inativo" ? null : (
          <span className="hidden sm:contents">
            <Button
              type="button"
              variant="secondary"
              {...soAdmin(podeAdministrar)}
              onClick={() => setActive("editar")}
            >
              Editar acesso
            </Button>
          </span>
        )}
        {itens.length > 0 ? (
          <RowActionsMenu ariaLabel={`Ações do usuário ${user.name}`}>
            {itens.map(({ rotulo, acao, ...item }) => (
              <RowActionsMenuItem key={rotulo} {...item} onSelect={acao}>
                {rotulo}
              </RowActionsMenuItem>
            ))}
          </RowActionsMenu>
        ) : null}
      </div>
      {erro ? <InlineError message={erro} className="type-aux" /> : null}
      {aviso ? (
        <p role="status" className="max-w-60 whitespace-normal type-aux text-success">
          {aviso}
        </p>
      ) : null}
      {perguntar === "mestre" ? (
        <ConfirmarDialog
          titulo={`Definir ${user.name} como e-mail mestre`}
          texto="Com o CMIaM fora do ar, a tela de entrada passa a pedir o e-mail e a senha desta conta. A conta mestre anterior deixa de ser."
          rotulo="Definir como mestre"
          onConfirmar={() =>
            executar(() => setMasterEmail(user.id), "Não foi possível definir o e-mail mestre.")
          }
          onFechar={() => setPerguntar(null)}
        />
      ) : null}
      {perguntar === "reativar" ? (
        <ConfirmarDialog
          titulo={`Reativar ${user.name}`}
          texto="A pessoa volta a ter acesso com o perfil que tinha. A carteira transferida não volta sozinha."
          rotulo="Reativar"
          onConfirmar={() => executar(() => reactivateUser(user.id), "Não foi possível reativar.")}
          onFechar={() => setPerguntar(null)}
        />
      ) : null}
      <DialogosDoUsuario
        {...props}
        gerido={gerido}
        noCmiam={noCmiam}
        active={active}
        setActive={setActive}
      />
    </div>
  );
}
