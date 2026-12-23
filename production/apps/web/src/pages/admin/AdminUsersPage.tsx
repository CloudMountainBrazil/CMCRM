import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useEffect, useState } from "react";
import {
  Badge,
  Input,
  RowActionsMenu,
  RowActionsMenuItem,
  SectionCard,
  SkeletonStack,
  Tabs,
} from "./ui.js";
import { KeyRound, ShieldCheck, Users, UsersRound } from "lucide-react";

import {
  listCapabilities,
  listPermissionProfiles,
  listTeams,
  listUsers,
  type CapabilityDto,
  type PermissionProfileDto,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";
import { AdminLayout } from "./AdminLayout.js";
import { CreateTeamDialog } from "./CreateTeamDialog.js";
import {
  userIdentityNote,
  userLastAccessLabel,
  userOriginLabel,
  userProfileLabel,
  userRoleLabel,
  userSecondFactorLabel,
  userStatusBadge,
  userTeamLabel,
} from "./format.js";
import { InviteUserDialog } from "./InviteUserDialog.js";
import {
  CreateProfileDialog,
  DeleteProfileButton,
  groupByCategory,
  NEW_PROFILE_NOTICE,
  EditProfileDialog,
} from "./PermissionProfileDialogs.js";
import { EditTeamDialog, TeamStateActions } from "./TeamDialogs.js";
import { EditUserAccessDialog } from "./EditUserAccessDialog.js";
import { AbrirCmiam, paginaDoCmiam, type PaginaDoCmiam } from "./AbrirCmiam.js";
import { PasswordPolicyPanel } from "./PasswordPolicyPanel.js";
import { useShellData } from "../../shell/useSession.js";
import {
  DeactivateUserDialog,
  MasterEmailButton,
  MOTIVO_SOMENTE_ORG_ADMIN,
  ReactivateUserButton,
  RemoveUserDialog,
  ResetPasswordButton,
  SetRoleButton,
} from "./UserLifecycleDialogs.js";

/** Concordância de número — "1 usuários ativos" é o tipo de detalhe que denuncia tela gerada. */
function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * CRM-ADM (HML58) — modo `managed`: a identidade é do CMIaM e o servidor responde 409 a convidar,
 * trocar perfil/acesso, reativar, redefinir senha e a criar/editar equipe e perfil. A tela não
 * oferece o que só falha: diz onde isso se faz e leva até lá. Em modo local nada disto aparece.
 */
function AvisoGeridoNoCmiam({ url }: { url: string }) {
  return (
    <div
      role="status"
      data-testid="aviso-gerido-cmiam"
      className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-3 font-sans type-aux text-text-soft sm:flex-row sm:items-center sm:justify-between"
    >
      <span>Usuários, equipes e perfis de acesso são geridos no CMIaM. Aqui você só consulta.</span>
      {/* Decisão do dono (09/12/2026): botão com a logo oficial do CMIaM. */}
      <AbrirCmiam url={url} testId="abrir-cmiam" />
    </div>
  );
}

type Aba = NonNullable<AdminUsersPageProps["initialTab"]>;

/** A página do CMIaM que corresponde à aba aberta (não há página de política de senha lá). */
const PAGINA_DA_ABA: Record<Aba, PaginaDoCmiam> = {
  lista: "pessoas",
  perfis: "perfis",
  equipes: "equipes",
  senha: "geral",
};

export interface AdminUsersPageProps {
  initialTab?: "lista" | "perfis" | "equipes" | "senha";
}

interface AdminUsersData {
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  capabilities: CapabilityDto[];
  loading: boolean;
  /** Fase 8 do doc 19: leitura que falhou tem nome próprio — ver `shared/mensagens.ts`. */
  erroDeCarregamento: string | null;
}

/** CRM-RES-B/R3: lista padrão só com quem trabalha; "Mostrar inativos" devolve desligados e removidos. */
function usuariosDaLista(users: UserDto[], mostrarInativos: boolean): UserDto[] {
  if (mostrarInativos) return users;
  return users.filter((u) => u.status === "ativo" || u.status === "convite-pendente");
}

/** Busca por nome ou e-mail, sem diferenciar maiúscula nem acento. */
function semAcento(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

const COLUNAS_DO_CMIAM = [
  { titulo: "Último acesso aqui", valor: userLastAccessLabel },
  { titulo: "Segundo fator", valor: userSecondFactorLabel },
  { titulo: "Origem", valor: userOriginLabel },
];

/** Lista do filtro "Mostrar inativos" e, no modo gerido, da busca. */
function usuariosFiltrados(users: UserDto[], mostrarInativos: boolean, busca: string): UserDto[] {
  const termo = semAcento(busca.trim());
  const lista = usuariosDaLista(users, mostrarInativos);
  if (!termo) return lista;
  return lista.filter((u) => semAcento(`${u.name} ${u.email}`).includes(termo));
}

/** O que o modo gerido acrescenta sob o nome: vínculo ausente e o que não coube em coluna. */
function DadosGeridosSobONome({ user }: { user: UserDto }) {
  return (
    <>
      {user.linkedToCmiam === false ? (
        <span className="block font-normal text-text-muted">Sem vínculo com o CMIaM</span>
      ) : null}
      {/* Perfil e equipe somem em tela estreita: repetidos aqui. */}
      <span className="block font-normal text-text-muted md:hidden">
        Perfil: {userProfileLabel(user)}
      </span>
      <span className="block font-normal text-text-muted sm:hidden">
        Equipe: {userTeamLabel(user)}
      </span>
      {/* Abaixo de `xl` as três colunas viram linhas sob o nome. */}
      {COLUNAS_DO_CMIAM.map((coluna) => (
        <span key={coluna.titulo} className="block font-normal text-text-muted xl:hidden">
          {coluna.titulo}: {coluna.valor(user)}
        </span>
      ))}
    </>
  );
}

function NotaDeSituacao({ user }: { user: UserDto }) {
  const nota = userIdentityNote(user);
  return nota ? <span className="type-aux text-text-muted">{nota}</span> : null;
}

function useAdminUsersData(): AdminUsersData & { refetch: () => void } {
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [data, setData] = useState<Omit<AdminUsersData, "erroDeCarregamento">>({
    users: [],
    teams: [],
    accessProfiles: [],
    capabilities: [],
    loading: true,
  });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // `includeInactive` aqui e só aqui: esta é a única tela cujo propósito inclui ver quem
    // foi desligado (Fase 1 do doc 14). Todo o resto do produto continua recebendo só quem
    // pode receber trabalho.
    Promise.all([
      listUsers({ includeInactive: true }),
      listTeams(),
      listPermissionProfiles(),
      listCapabilities(),
    ]).then(
      ([users, teams, accessProfiles, capabilities]) => {
        if (!cancelled) setData({ users, teams, accessProfiles, capabilities, loading: false });
      },
      (erro: unknown) => {
        if (!cancelled) {
          setErroDeCarregamento(mensagemDeCarregamento(erro, "os usuários e as equipes"));
          setData((atual) => ({ ...atual, loading: false }));
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [generation]);

  return { ...data, erroDeCarregamento, refetch: () => setGeneration((g) => g + 1) };
}

/**
 * No modo gerido, a conta vinculada é desativada, removida e reativada no CMIaM (o servidor responde
 * 409); só a conta SEM vínculo é tratada aqui (CRM-L14, 20b).
 */
function geridaNoCmiam(user: UserDto, gerido: boolean): boolean {
  return gerido && user.linkedToCmiam !== false;
}

/** Item de menu que leva ao console, no lugar das ações que são feitas lá. */
function ItemAbrirCmiam({ url }: { url: string }) {
  return (
    <RowActionsMenuItem onSelect={() => window.open(url, "_blank", "noopener,noreferrer")}>
      Abrir o CMIaM (nova aba)
    </RowActionsMenuItem>
  );
}

/**
 * CMCRM-049 (QA F4, reteste R3, 10/11/2026) — terceira rodada do mesmo defeito: abaixo de
 * `sm`, as ações da linha viram um único gatilho "Ações" com menu suspenso, em vez da pilha de
 * botões (que continua, inalterada, a partir de `sm` — ver `AdminUsersPage`).
 *
 * Reativar/Remover/Editar acesso/Redefinir senha/Desativar entram no menu (os quatro últimos
 * citados no achado original: "Ed", "Red", "Desa", "Rem" cortados em 390px). Definir e-mail
 * mestre/Promover-Rebaixar — ações raras, de administrador para administrador, não citadas no
 * achado — continuam só na pilha larga; aparecer apenas a partir de `sm` não é regressão, é o
 * mesmo alcance de antes desta correção.
 *
 * `active` guarda qual diálogo está pedido; os diálogos (`DeactivateUserDialog` etc.) ficam
 * FORA do `RowActionsMenu`, nunca dentro do `DropdownMenu.Content` dele — achado real desta
 * depuração: o conteúdo do menu é desmontado quando ele fecha, e um diálogo aberto como filho
 * dali desmontava ANTES de aparecer. Por isso os diálogos abaixo são controlados por fora
 * (`open`/`onOpenChange` de `UserLifecycleDialogs.tsx`/`EditUserAccessDialog.tsx`), e o item de
 * menu só troca este estado — nunca abre o diálogo diretamente.
 */
function UserRowActionsMenu({
  user,
  users,
  teams,
  accessProfiles,
  cmiamUrl,
  onDone,
}: {
  user: UserDto;
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  /** Não nulo = identidade no CMIaM: as ações que o servidor recusa (409) nem aparecem. */
  cmiamUrl: string | null;
  onDone: () => void;
}) {
  const { user: actor } = useShellData();
  const gerido = cmiamUrl !== null;
  const podeAdministrar = actor?.role === "org_admin";
  const title = podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN;
  const [active, setActive] = useState<"editar" | "senha" | "desativar" | "remover" | null>(null);

  if (user.status === "removido") {
    return <span className="type-aux text-text-muted">—</span>;
  }

  if (user.status === "inativo") {
    return (
      <>
        <RowActionsMenu ariaLabel={`Ações do usuário ${user.name}`}>
          {cmiamUrl !== null && geridaNoCmiam(user, gerido) ? (
            <ItemAbrirCmiam url={paginaDoCmiam(cmiamUrl, "pessoas", user.cmiamExternalId)} />
          ) : (
            <>
              <ReactivateUserButton
                user={user}
                onDone={onDone}
                trigger={({ activate, label, disabled }) => (
                  <RowActionsMenuItem onSelect={activate} disabled={disabled}>
                    {label}
                  </RowActionsMenuItem>
                )}
              />
              <RowActionsMenuItem
                onSelect={() => setActive("remover")}
                disabled={!podeAdministrar}
                title={title}
                variant="danger"
              >
                Remover
              </RowActionsMenuItem>
            </>
          )}
        </RowActionsMenu>
        <RemoveUserDialog
          user={user}
          users={users}
          onDone={onDone}
          open={active === "remover"}
          onOpenChange={(open) => setActive(open ? "remover" : null)}
        />
      </>
    );
  }

  return (
    <>
      <RowActionsMenu ariaLabel={`Ações do usuário ${user.name}`}>
        {gerido ? null : (
          <>
            <RowActionsMenuItem
              onSelect={() => setActive("editar")}
              disabled={!podeAdministrar}
              title={title}
            >
              Editar acesso
            </RowActionsMenuItem>
            <RowActionsMenuItem
              onSelect={() => setActive("senha")}
              disabled={!podeAdministrar}
              title={title}
            >
              Redefinir senha
            </RowActionsMenuItem>
          </>
        )}
        {cmiamUrl !== null && geridaNoCmiam(user, gerido) ? (
          <ItemAbrirCmiam url={paginaDoCmiam(cmiamUrl, "pessoas", user.cmiamExternalId)} />
        ) : (
          <>
            <RowActionsMenuItem
              onSelect={() => setActive("desativar")}
              disabled={!podeAdministrar}
              title={title}
              variant="danger"
            >
              Desativar
            </RowActionsMenuItem>
            <RowActionsMenuItem
              onSelect={() => setActive("remover")}
              disabled={!podeAdministrar}
              title={title}
              variant="danger"
            >
              Remover
            </RowActionsMenuItem>
          </>
        )}
      </RowActionsMenu>
      {gerido ? null : (
        <>
          <EditUserAccessDialog
            user={user}
            teams={teams}
            profiles={accessProfiles}
            onDone={onDone}
            open={active === "editar"}
            onOpenChange={(open) => setActive(open ? "editar" : null)}
          />
          <ResetPasswordButton
            user={user}
            onDone={onDone}
            open={active === "senha"}
            onOpenChange={(open) => setActive(open ? "senha" : null)}
          />
        </>
      )}
      <DeactivateUserDialog
        user={user}
        users={users}
        onDone={onDone}
        open={active === "desativar"}
        onOpenChange={(open) => setActive(open ? "desativar" : null)}
      />
      <RemoveUserDialog
        user={user}
        users={users}
        onDone={onDone}
        open={active === "remover"}
        onOpenChange={(open) => setActive(open ? "remover" : null)}
      />
    </>
  );
}

/**
 * Pilha de botões da linha (>= sm), extraída de `AdminUsersPage` no CRM-ADM só para a página não
 * estourar a complexidade cognitiva ao ganhar o modo `managed` (`gerido`): sem mudança de
 * comportamento em modo local.
 */
function UserRowActionsStack({
  user,
  users,
  teams,
  accessProfiles,
  cmiamUrl,
  onDone,
}: {
  user: UserDto;
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  cmiamUrl: string | null;
  onDone: () => void;
}) {
  if (user.status === "removido") {
    return <span className="type-aux text-text-muted">—</span>;
  }
  const gerido = cmiamUrl !== null;
  const abrir =
    cmiamUrl !== null && geridaNoCmiam(user, gerido) ? (
      <AbrirCmiam
        url={paginaDoCmiam(cmiamUrl, "pessoas", user.cmiamExternalId)}
        nome={user.name}
        compacto
      />
    ) : null;
  if (user.status === "inativo") {
    return (
      abrir ?? (
        <>
          <ReactivateUserButton user={user} onDone={onDone} />
          <RemoveUserDialog user={user} users={users} onDone={onDone} />
        </>
      )
    );
  }
  return (
    <>
      {user.role === "org_admin" && !user.isMasterEmail ? (
        <MasterEmailButton user={user} onDone={onDone} />
      ) : null}
      {user.isMasterEmail || gerido ? null : <SetRoleButton user={user} onDone={onDone} />}
      {gerido ? null : (
        <EditUserAccessDialog user={user} teams={teams} profiles={accessProfiles} onDone={onDone} />
      )}
      {/* F4 do doc 17: só para conta ativa ou com convite pendente — redefinir a senha de quem
          está desativado criaria uma credencial que não entra em lugar nenhum (o servidor
          recusa, e esconder o botão evita o 400 previsível). */}
      {gerido ? null : <ResetPasswordButton user={user} onDone={onDone} />}
      {abrir ?? (
        <>
          <DeactivateUserDialog user={user} users={users} onDone={onDone} />
          <RemoveUserDialog user={user} users={users} onDone={onDone} />
        </>
      )}
    </>
  );
}

/** A aba "Usuários": filtro de inativos e, no modo gerido, busca e as colunas do CMIaM. */
function ListaDeUsuarios({
  users,
  teams,
  accessProfiles,
  cmiamUrl,
  onDone,
}: {
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  cmiamUrl: string | null;
  onDone: () => void;
}) {
  const gerido = Boolean(cmiamUrl);
  // CRM-RES-B/R3: por padrão a lista mostra só quem trabalha; desligados/removidos (inclusive
  // usuários de teste) ficam atrás deste filtro. Nada é apagado — a trilha segue intacta.
  const [mostrarInativos, setMostrarInativos] = useState(false);
  const [busca, setBusca] = useState("");
  const usuariosVisiveis = usuariosFiltrados(users, mostrarInativos, gerido ? busca : "");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 font-sans text-xs text-text-soft">
          <input
            type="checkbox"
            checked={mostrarInativos}
            onChange={(e) => setMostrarInativos(e.target.checked)}
          />
          Mostrar inativos
        </label>
        {gerido ? (
          <Input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome ou e-mail"
            aria-label="Buscar por nome ou e-mail"
            className="w-full sm:w-72"
          />
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full border-collapse font-sans text-xs">
          <thead>
            <tr className="border-b border-border text-left type-eyebrow text-text-muted">
              <th className="px-3 py-2 type-th text-text-muted">Nome</th>
              {/* U-CRMB-21 (QA F3, 09/11/2026, CMCRM-049): colunas secundárias colapsam
                em telas estreitas (390px) em vez de depender só do scroll horizontal
                do wrapper acima — Nome/Status/Ações são as 3 que sobram sempre. */}
              <th className="hidden px-3 py-2 type-th text-text-muted sm:table-cell">Função</th>
              <th className="hidden px-3 py-2 type-th text-text-muted md:table-cell">Perfil</th>
              <th className="hidden px-3 py-2 type-th text-text-muted sm:table-cell">Equipe</th>
              <th className="px-3 py-2 type-th text-text-muted">
                {gerido ? "Situação" : "Status"}
              </th>
              {gerido
                ? COLUNAS_DO_CMIAM.map((coluna) => (
                    <th
                      key={coluna.titulo}
                      className="hidden px-3 py-2 type-th text-text-muted xl:table-cell"
                    >
                      {coluna.titulo}
                    </th>
                  ))
                : null}
              <th className="px-3 py-2 text-right type-th text-text-muted">Ações</th>
            </tr>
          </thead>
          <tbody>
            {usuariosVisiveis.map((user) => {
              const badge = userStatusBadge(user);
              return (
                <tr key={user.id} className="border-b border-border last:border-b-0">
                  <td className="px-3 py-2 font-medium text-text">
                    <span className="flex flex-col">
                      <span className="flex items-center gap-1.5">
                        {user.name}
                        {user.isMasterEmail ? <Badge variant="success">E-mail mestre</Badge> : null}
                      </span>
                      <span className="font-normal text-text-muted">{user.email}</span>
                      {gerido ? <DadosGeridosSobONome user={user} /> : null}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 text-text-soft sm:table-cell">
                    {userRoleLabel(user)}
                  </td>
                  <td className="hidden px-3 py-2 text-text-soft md:table-cell">
                    {userProfileLabel(user)}
                  </td>
                  <td className="hidden px-3 py-2 text-text-muted sm:table-cell">
                    {userTeamLabel(user)}
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-col items-start gap-1">
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {gerido ? <NotaDeSituacao user={user} /> : null}
                      {user.deactivationReason ? (
                        <span className="type-aux text-text-muted">{user.deactivationReason}</span>
                      ) : null}
                    </span>
                  </td>
                  {gerido
                    ? COLUNAS_DO_CMIAM.map((coluna) => (
                        <td
                          key={coluna.titulo}
                          className="hidden px-3 py-2 text-text-soft xl:table-cell"
                        >
                          {coluna.valor(user)}
                        </td>
                      ))
                    : null}
                  {/* CMCRM-049 (reteste R2 F4, 390px): `flex-wrap` não bastava -- numa
                    tabela de layout automático a celula cresce para caber a linha de
                    botoes inteira (largura max-content), e so o SCROLL HORIZONTAL DA
                    TABELA sobrava para ver o resto, cortando o ultimo botao na borda
                    da viewport. `flex-col` empilha um botao por linha: a celula passa
                    a exigir so a largura do botao mais largo, bem menor que a soma de
                    todos, e nada precisa de scroll para aparecer inteiro. */}
                  <td className="w-px px-3 py-2 align-top">
                    {/* >= sm: pilha de botões, inalterada desde o reteste R2. */}
                    <div className="hidden flex-col items-stretch gap-1.5 sm:flex">
                      <UserRowActionsStack
                        user={user}
                        users={users}
                        teams={teams}
                        accessProfiles={accessProfiles}
                        cmiamUrl={cmiamUrl}
                        onDone={onDone}
                      />
                    </div>
                    {/* < sm (CMCRM-049, reteste R3 F4, 390px): a pilha empilhada
                      (`flex-col`, resolvida no reteste anterior) ainda cortava o
                      texto do botão — a célula às vezes tem menos largura disponível
                      que o botão mais largo da pilha. Um gatilho só ("Ações"), com as
                      MESMAS ações num menu suspenso. */}
                    <div className="flex justify-end sm:hidden">
                      <UserRowActionsMenu
                        user={user}
                        users={users}
                        teams={teams}
                        accessProfiles={accessProfiles}
                        cmiamUrl={cmiamUrl}
                        onDone={onDone}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {busca.trim() && usuariosVisiveis.length === 0 ? (
        <p role="status" className="font-sans type-aux text-text-muted">
          Ninguém com esse nome ou e-mail.
        </p>
      ) : null}
    </div>
  );
}

/**
 * `/app/admin/users` + `/app/admin/teams` — 3 abas (Usuários/Perfis de acesso/Equipes).
 *
 * Fase 1 do doc 14: as três abas deixaram de ser só leitura. Usuários ganharam ciclo de vida
 * real (desativar/reativar/remover, com transferência de carteira); perfis deixaram de ser um
 * catálogo fixo de 4 e viraram dado editável da organização, com a matriz de capacidades que
 * os guards do backend consultam de verdade; equipes ganharam renomear, trocar gestor,
 * desativar e excluir.
 */
export function AdminUsersPage({ initialTab = "lista" }: AdminUsersPageProps) {
  const data = useAdminUsersData();
  const { motivoDaIndisponibilidade, cmiamAdminUrl } = useShellData();
  // CRM-ADM: o servidor só entrega `cmiamAdminUrl` com a integração em `managed` (e a org_admin).
  const [aba, setAba] = useState<Aba>(initialTab);
  const gerido = Boolean(cmiamAdminUrl);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  /**
   * CMCRM-F4-012 (QA F4, 10/11/2026): a lista de usuários (`useAdminUsersData`) é uma
   * consulta própria desta tela, separada da sessão do shell (`useShellData`) — sob 429 num
   * dos sete pedidos paralelos que a sessão faz ao montar (doc 10 §6), a lista aqui carrega
   * normalmente, mas `useShellData().user` fica `null`, e "Promover"/"Editar acesso"/
   * "Remover" (que leem `actor?.role === "org_admin"` para decidir se habilitam) mostravam a
   * dica "Apenas o Administrador da Organização pode fazer isso" — errada: quem está vendo
   * isso PODE ser org_admin, só não dá pra saber agora. Mesmo gate que `IntegrationGate.tsx`
   * já usa para a mesma falha, aqui antes de qualquer botão decidir algo sobre `actor`.
   */
  if (motivoDaIndisponibilidade) {
    return (
      <AdminLayout active="usuarios" title="Usuários e equipes" publishTitle>
        <InlineError message={motivoDaIndisponibilidade} variant="banner" />
      </AdminLayout>
    );
  }

  if (data.erroDeCarregamento) {
    return (
      <AdminLayout active="usuarios" title="Usuários e equipes" publishTitle>
        <InlineError message={data.erroDeCarregamento} variant="banner" />
      </AdminLayout>
    );
  }

  if (data.loading) {
    return (
      <AdminLayout active="usuarios" title="Usuários e equipes" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const { users, teams, accessProfiles, capabilities } = data;
  const activeUsers = users.filter((u) => u.status === "ativo" || u.status === "convite-pendente");
  const activeProfile: PermissionProfileDto | undefined =
    accessProfiles.find((profile) => profile.id === selectedProfileId) ?? accessProfiles[0];

  return (
    <AdminLayout
      active="usuarios"
      title="Usuários e equipes"
      publishTitle
      description={[
        plural(activeUsers.length, "usuário ativo", "usuários ativos"),
        plural(users.length - activeUsers.length, "desligado", "desligados"),
        plural(teams.length, "equipe", "equipes"),
        plural(accessProfiles.length, "perfil de acesso", "perfis de acesso"),
      ].join(" · ")}
      actions={
        gerido ? null : (
          <InviteUserDialog teams={teams} profiles={accessProfiles} onInvited={data.refetch} />
        )
      }
    >
      {gerido ? (
        <AvisoGeridoNoCmiam url={paginaDoCmiam(cmiamAdminUrl!, PAGINA_DA_ABA[aba])} />
      ) : null}
      <Tabs
        ariaLabel="Abas de Usuários e equipes"
        value={aba}
        onValueChange={(valor) => setAba(valor as Aba)}
        wrap
        items={[
          {
            value: "lista",
            label: "Usuários",
            icon: <Users />,
            content: (
              <ListaDeUsuarios
                users={users}
                teams={teams}
                accessProfiles={accessProfiles}
                cmiamUrl={cmiamAdminUrl}
                onDone={data.refetch}
              />
            ),
          },
          {
            value: "perfis",
            label: "Perfis de acesso",
            icon: <ShieldCheck />,
            content: (
              <div className="flex flex-col gap-3">
                {gerido ? null : (
                  <div className="flex justify-end">
                    <CreateProfileDialog capabilities={capabilities} onDone={data.refetch} />
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[220px_1fr]">
                  <div className="flex flex-col gap-0.5 rounded-lg border border-border bg-surface p-1.5">
                    {accessProfiles.map((profile) => (
                      <button
                        key={profile.id}
                        type="button"
                        aria-current={activeProfile?.id === profile.id ? "true" : undefined}
                        onClick={() => setSelectedProfileId(profile.id)}
                        className="flex h-8 items-center rounded-md px-2.5 text-left font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=true]:bg-mist aria-[current=true]:font-semibold aria-[current=true]:text-accent"
                      >
                        {profile.name}
                      </button>
                    ))}
                  </div>
                  {activeProfile ? (
                    <SectionCard bodyClassName="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="flex items-center gap-1.5 type-card-title text-text">
                          {activeProfile.name}
                          <Badge variant="inactive">
                            {plural(activeProfile.userCount, "usuário", "usuários")}
                          </Badge>
                          {activeProfile.isSystem ? (
                            <Badge variant="inactive">Perfil de sistema</Badge>
                          ) : null}
                        </h4>
                        {gerido ? null : (
                          <div className="flex flex-wrap gap-1.5">
                            <EditProfileDialog
                              profile={activeProfile}
                              capabilities={capabilities}
                              onDone={data.refetch}
                            />
                            {activeProfile.isSystem ? null : (
                              <DeleteProfileButton profile={activeProfile} onDone={data.refetch} />
                            )}
                          </div>
                        )}
                      </div>
                      <p className="font-sans type-aux text-text-soft">{NEW_PROFILE_NOTICE}</p>
                      <div className="flex flex-col gap-3">
                        {groupByCategory(capabilities).map(([category, items]) => (
                          <section key={category} aria-label={category} className="flex flex-col">
                            <h5 className="type-eyebrow text-text-muted">{category}</h5>
                            {items.map((capability) => {
                              const granted = activeProfile.capabilities.includes(capability.key);
                              return (
                                <div
                                  key={capability.key}
                                  className="flex items-center justify-between gap-2 border-b border-border py-2 font-sans type-aux last:border-b-0"
                                >
                                  <span className="text-text">{capability.label}</span>
                                  <span
                                    className={
                                      granted ? "text-text-muted" : "font-medium text-danger"
                                    }
                                  >
                                    {granted ? "Permitido" : "Sem acesso"}
                                  </span>
                                </div>
                              );
                            })}
                          </section>
                        ))}
                      </div>
                    </SectionCard>
                  ) : null}
                </div>
              </div>
            ),
          },
          {
            value: "equipes",
            label: "Equipes",
            icon: <UsersRound />,
            content: (
              <div className="flex flex-col gap-3">
                {gerido ? null : (
                  <div className="flex justify-end">
                    <CreateTeamDialog onCreated={data.refetch} />
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {teams.map((team) => (
                    <div
                      key={team.id}
                      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface p-4"
                    >
                      <span className="flex items-center gap-1.5 type-card-title text-text">
                        {team.name}
                        {team.isActive ? null : <Badge variant="inactive">Desativada</Badge>}
                      </span>
                      <span className="font-sans type-aux text-text-muted">
                        {plural(team.memberCount, "membro", "membros")}
                      </span>
                      <span className="font-sans type-aux text-text-muted">
                        Gestor: {team.managerName ?? "—"}
                      </span>
                      {gerido ? null : (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <EditTeamDialog team={team} users={users} onDone={data.refetch} />
                          <TeamStateActions team={team} onDone={data.refetch} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ),
          },
          {
            value: "senha",
            label: "Política de senha",
            icon: <KeyRound />,
            /**
             * F3 do doc 17 (01/09/2026) — a política de senha da organização.
             *
             * Aba, e não um cartão no topo da lista: é a mesma alçada (org_admin) e a mesma tela
             * conceitual, mas uma frequência de uso completamente diferente da de convidar e
             * desligar gente. Fica por último pela mesma razão.
             */
            content: <PasswordPolicyPanel cmiamUrl={cmiamAdminUrl} />,
          },
        ]}
      />
    </AdminLayout>
  );
}
