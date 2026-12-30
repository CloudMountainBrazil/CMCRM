import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
// doc 10 §6 item 1 (achado da Fase 0): @Inject() explícito em todo construtor Nest.
import { randomInt } from "node:crypto";
import {
  PERFIS_COMERCIAIS_DONOS_DE_ADMIN,
  PERFIS_COMERCIAIS_QUE_ATRIBUEM,
} from "../opportunities/perfis-que-atribuem.js";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  avisoDeDemandas,
  contarDemandasQueCitam,
  identificaContato,
  separarContatos,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import { hasCapability } from "../permissions/capability.js";
import { PermissionProfilesService } from "../permissions/permission-profiles.service.js";
import { PasswordPolicyService } from "../password-policy/password-policy.service.js";
import { alertarAdministradores } from "../cmiam-login/cmiam-auditoria.js";
import { lockEmail } from "../cmiam-integration/email-lock.js";
import { existsOtherActiveAdmin, lockOrganizationAdmins } from "./last-admin.js";
import { recusaPorVolume } from "../privacy/erasure-texto.js";
import { iniciarLimpezaDeTexto } from "../privacy/erasure-texto-temporal.js";
import {
  clearLocalDeactivation,
  contarHomonimosDoUsuario,
  enqueueProductEvent,
  eraseUserAccount,
} from "./erase-user.js";
import { USER_AUDIT_PURGER, type UserAuditPurger } from "./user-audit-purger.js";
import {
  countTeamMembers,
  countTeamSalesTargets,
  isValidTeamManager,
  lockTeamRow,
} from "./team-rules.js";
import {
  violacoesDaPolitica,
  mensagemDeViolacao,
  type PoliticaDeSenha,
} from "../password-policy/password-policy.core.js";
import type { CreateTeamDto } from "./dto/create-team.dto.js";
import type { InviteUserDto } from "./dto/invite-user.dto.js";
import type { UpdateMyProfileDto } from "./dto/update-my-profile.dto.js";
import type { UpdateUserAssignmentDto } from "./dto/update-user-assignment.dto.js";
import type { SetUserRoleDto } from "./dto/set-user-role.dto.js";
import { empresaAcompanhaDono } from "../opportunities/company-follows-owner.js";

/**
 * Dona de `users`/`teams` (doc 10 §2 item 3 — monólito modular, nenhum outro módulo
 * consulta essas tabelas direto). `OrganizationsService.bootstrap` usa
 * `insertAdminUser`/`insertTeams` recebendo a transação já aberta no pool de bootstrap
 * (`KYSELY_BOOTSTRAP_DB`, migration 0003) — a orquestração/abertura da transação é do
 * módulo `organizations` (é ele quem sabe que este é o fluxo especial sem tenant ainda),
 * mas o formato das linhas inseridas continua responsabilidade deste serviço.
 */
@Injectable()
export class UsersTeamsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    // F4 do doc 17: o lugar da credencial deixou de ser o realm e passou a ser `users`. Este
    // serviço não fala mais com provedor de identidade nenhum — fala com `AuthService`, que é
    // o caminho ÚNICO por onde toda senha deste produto passa (política, histórico, revogação).
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PermissionProfilesService)
    private readonly permissionProfiles: PermissionProfilesService,
    // F3 do doc 17: a senha temporária do convite passa a ser montada segundo a política da
    // organização — é a única senha que este produto gera hoje.
    @Inject(PasswordPolicyService)
    private readonly passwordPolicy: PasswordPolicyService,
    // F4 (C5): a trilha de auditoria do titular eliminado sai pela role `cmcrm_retention` do worker.
    @Inject(USER_AUDIT_PURGER) private readonly auditPurger: UserAuditPurger,
  ) {}

  /**
   * F3 do doc 17 (01/09/2026) — a senha temporária do convite, montada PARA CABER NA POLÍTICA.
   *
   * O que havia aqui era `randomUUID()`: 36 caracteres, mas hexadecimal minúsculo com hifens —
   * nenhuma letra maiúscula, nunca. Numa organização cuja política exige maiúscula, a senha
   * entregue seria uma que a própria tela de troca recusaria, e o convite falharia por um motivo
   * que ninguém leria na tela.
   *
   * F4 NÃO MUDOU UMA LINHA DESTA FUNÇÃO — mudou o destino dela. A senha era criada como
   * credencial temporária no realm; agora é gravada por `AuthService.definirSenha` com
   * `exigirTrocaDepois: true`, que é o mesmo "vale para o primeiro acesso e nada mais".
   *
   * Uma classe de cada e o resto do alfabeto inteiro, embaralhados por CHAVE aleatória
   * (decorate-sort-undecorate com `randomInt`) — não `Math.random`, e não `sort` com comparador
   * aleatório, que não é uma permutação uniforme e ainda depende da implementação do sort. A
   * senha passa por `violacoesDaPolitica` no fim: construir certo e conferir depois custa nada.
   *
   * Ela é `temporary: true` no realm — vale para o primeiro acesso e nada mais.
   */
  private senhaTemporaria(politica: PoliticaDeSenha): string {
    const MAIUSCULAS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const MINUSCULAS = "abcdefghijkmnpqrstuvwxyz";
    const NUMEROS = "23456789";
    const ESPECIAIS = "!@#$%&*+-=?";
    const alfabeto = MAIUSCULAS + MINUSCULAS + NUMEROS + ESPECIAIS;

    // `randomInt` tem teto exclusivo e distribuição uniforme — `randomBytes(1) % n` enviesa
    // para os primeiros caracteres sempre que 256 não é múltiplo de `n`. `charAt` em vez de
    // índice porque este pacote roda com `noUncheckedIndexedAccess`: indexar devolveria
    // `string | undefined` para um acesso que nunca pode falhar.
    const sortear = (conjunto: string): string => conjunto.charAt(randomInt(conjunto.length));

    const comprimento = Math.max(24, politica.comprimento_minimo);
    const caracteres = [
      sortear(MAIUSCULAS),
      sortear(MINUSCULAS),
      sortear(NUMEROS),
      sortear(ESPECIAIS),
    ];
    while (caracteres.length < comprimento) caracteres.push(sortear(alfabeto));

    const senha = caracteres
      .map((caractere) => ({ caractere, chave: randomInt(2 ** 31) }))
      .sort((a, b) => a.chave - b.chave)
      .map((item) => item.caractere)
      .join("");
    const violacoes = violacoesDaPolitica(senha, politica);
    if (violacoes.length > 0) {
      throw new BadRequestException(
        `a senha temporária sorteada não cumpriu a política desta organização. ${mensagemDeViolacao(violacoes)}`,
      );
    }
    return senha;
  }

  /**
   * Sem `.returning()` de propósito: `cmcrm_bootstrap` (migration 0003) só tem GRANT
   * INSERT em `users` — `INSERT ... RETURNING` exige também SELECT no Postgres, e dar
   * SELECT a uma role cuja única razão de existir é "criar o primeiro tenant" violaria o
   * princípio de privilégio mínimo documentado na própria migration. Achado real desta
   * fase (doc 10 §6): descoberto em runtime ("permission denied for table users"), não
   * óbvio a partir do schema de grants sozinho.
   */
  async insertAdminUser(
    trx: Transaction<Database>,
    params: { organizationId: string; email: string; name: string; passwordHash: string | null },
  ): Promise<void> {
    await trx
      .insertInto("users")
      .values({
        organization_id: params.organizationId,
        email: params.email.trim().toLowerCase(),
        name: params.name,
        role: "org_admin",
        status: "ativo",
        /**
         * F4: o fundador nasce COM senha — a que ele digitou no wizard, já derivada por
         * `OrganizationsService.bootstrap` (scrypt fora da transação, para não segurar uma
         * conexão do pool privilegiado durante ~100ms de CPU). Antes ela ia para o realm e esta
         * linha nascia sem credencial nenhuma.
         *
         * `must_change_password: true` (ordem do dono, 19/09/2026): a senha do wizard é
         * escolhida por quem instala, não pelo dono do sistema — o fundador precisa trocá-la
         * no primeiro login, igual ao convidado, que já recebe uma temporária.
         */
        password_hash: params.passwordHash,
        // Sem senha (CMIaM): não há o que trocar.
        password_changed_at: params.passwordHash ? new Date().toISOString() : null,
        must_change_password: params.passwordHash !== null,
        // Fase 9 (D32): o admin fundador do tenant é o e-mail mestre por padrão — pode ser
        // transferido depois via setMasterEmail, mas a organização nunca nasce sem um.
        is_master_email: true,
      })
      .execute();
  }

  async insertTeams(
    trx: Transaction<Database>,
    organizationId: string,
    names: string[],
  ): Promise<void> {
    if (names.length === 0) return;
    await trx
      .insertInto("teams")
      .values(names.map((name) => ({ organization_id: organizationId, name })))
      .execute();
  }

  /**
   * Fase 1 do doc 14: por padrão devolve só quem pode receber trabalho — usuário desativado
   * ou removido some das listas de atribuição sem que cada tela precise lembrar de filtrar
   * (era o segundo pedaço do critério de aceite "usuário desativado ... some das listas de
   * atribuição"). A tela de Administração pede `includeInactive` explicitamente, porque lá o
   * ponto é justamente ver e reativar quem foi desligado.
   *
   * CMCRM-019 (QA E2E 08/11/2026): o mesmo path HTTP serve dois contratos bem diferentes, e
   * `apps/web` já fixa os dois (`UsersListAdminGuard` decide qual roda, por `includeInactive`
   * na query, sem mudar a rota). Sem `includeInactive`: seletor de responsável usado por
   * Oportunidades/Tarefas/Empresas/Leads/Equipes/Alçadas/Pipelines/Meu Dia — qualquer membro
   * autenticado, projeção mínima (id, nome), sem e-mail nem perfil. Com `includeInactive=true`:
   * listagem administrativa completa (e-mail, role, perfil, motivo de desativação) — só quem
   * `UsersListAdminGuard` deixar passar (`org_admin`), mesmo critério que approval-tiers e
   * pipelines já usam para separar leitura de negócio vs. administração.
   */
  async listUsers(
    tenantContext: TenantContext,
    options: { includeInactive?: boolean; assignable?: boolean; eligibleOwner?: boolean } = {},
  ) {
    return withTenant(this.db, tenantContext, (trx) => {
      if (!options.includeInactive) {
        // `analytics.service.ts` consome este mesmo retorno server-side (nunca pela rota
        // HTTP, então nunca passa pelo `UsersListAdminGuard`) e precisa de `teamId`/`teamName`
        // para agrupar métricas por equipe — não é o dado sensível apontado em CMCRM-019
        // (e-mail/role/perfil), por isso continua na projeção mínima.
        return (
          trx
            .selectFrom("users")
            .leftJoin("teams", "teams.id", "users.team_id")
            .select(["users.id", "users.name", "users.team_id as teamId", "teams.name as teamName"])
            // AUD-CMCRM-004: `assignable` é o filtro dos seletores de dono — só `ativo` recebe
            // trabalho. O padrão segue incluindo `convite-pendente` (telas que veem convites).
            .where(
              "users.status",
              "in",
              options.assignable || options.eligibleOwner
                ? ["ativo"]
                : ["ativo", "convite-pendente"],
            )
            // CRM-VIDEO5 (D9): seletor de dono de OPORTUNIDADE — só quem tem perfil comercial
            // (a mesma regra da fila "Sem dono", `perfilComercialPodeAtribuir`). Conta técnica
            // sem perfil comercial não aparece. Só filtra a lista; a API de atribuição não muda.
            .$if(Boolean(options.eligibleOwner), (qb) =>
              qb
                .leftJoin("permission_profiles as pp", "pp.id", "users.permission_profile_id")
                .where((eb) =>
                  // CRM-VIDEO5b: org_admin só com perfil comercial (`perfilComercialPodeSerDono`).
                  eb.or([
                    eb.and([
                      eb("users.role", "=", "org_admin"),
                      eb("pp.slug", "in", [...PERFIS_COMERCIAIS_DONOS_DE_ADMIN]),
                    ]),
                    eb("pp.slug", "in", [...PERFIS_COMERCIAIS_QUE_ATRIBUEM]),
                  ]),
                ),
            )
            .orderBy("users.name")
            .execute()
        );
      }

      return trx
        .selectFrom("users")
        .leftJoin("teams", "teams.id", "users.team_id")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select([
          "users.id",
          "users.name",
          "users.email",
          "users.role",
          "users.status",
          "users.team_id as teamId",
          "teams.name as teamName",
          "users.deactivated_at as deactivatedAt",
          "users.deactivation_reason as deactivationReason",
          "users.removed_at as removedAt",
          "users.is_master_email as isMasterEmail",
          "permission_profiles.id as permissionProfileId",
          "permission_profiles.slug as permissionProfileSlug",
          "permission_profiles.name as permissionProfileName",
          "permission_profiles.capabilities as permissionProfileCapabilities",
          // CRM-L14 (20b): conta com vínculo ao CMIaM (em qualquer estado) só se reativa lá; a tela
          // usa isto para mostrar "Reativar" só na conta local.
          sql<boolean>`exists (
            select 1 from iam_account_link
            where iam_account_link.organization_id = users.organization_id
              and iam_account_link.local_user_id = users.id
          )`.as("linkedToCmiam"),
          // O `sub` da pessoa no CMIaM: a tela usa para abrir a ficha dela lá.
          sql<string | null>`(
            select iam_account_link.external_id from iam_account_link
            where iam_account_link.organization_id = users.organization_id
              and iam_account_link.local_user_id = users.id
              and iam_account_link.status = 'active'
            limit 1
          )`.as("cmiamExternalId"),
          // Do CMIaM e do último login (0170). Uma linha de vínculo por conta: as subconsultas não se misturam.
          sql<{
            status: string | null;
            mfaEnrolled: boolean | null;
            origin: string | null;
            authSource: string | null;
            lastLoginAt: string | null;
          } | null>`(
            select json_build_object(
              'status', l.identity_status, 'mfaEnrolled', l.identity_mfa_enrolled,
              'origin', l.identity_origin, 'authSource', l.auth_source,
              'lastLoginAt', l.last_login_at)
            from iam_account_link l
            where l.organization_id = users.organization_id
              and l.local_user_id = users.id
              and l.status = 'active'
            limit 1
          )`.as("cmiamIdentity"),
        ])
        .orderBy("users.name")
        .execute();
    });
  }

  async listTeams(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const teams = await trx
        .selectFrom("teams")
        .leftJoin("users as manager", "manager.id", "teams.manager_user_id")
        .select([
          "teams.id",
          "teams.name",
          "teams.description",
          "teams.manager_user_id as managerUserId",
          "manager.name as managerName",
          "teams.is_active as isActive",
        ])
        .orderBy("teams.name")
        .execute();

      // Só conta quem ainda existe de fato — usuário removido continua na tabela por causa
      // das FKs de histórico (migration 0037) e inflaria a contagem de membros da equipe.
      const counts = await trx
        .selectFrom("users")
        .select(["team_id", (eb) => eb.fn.countAll().as("count")])
        .where("team_id", "is not", null)
        .where("status", "!=", "removido")
        .groupBy("team_id")
        .execute();
      const countByTeam = new Map(counts.map((c) => [c.team_id as string, Number(c.count)]));

      return teams.map((team) => ({ ...team, memberCount: countByTeam.get(team.id) ?? 0 }));
    });
  }

  async createTeam(tenantContext: TenantContext, dto: CreateTeamDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // Mesma disciplina de `updateTeam`: a FK do Postgres ignora RLS, então o gestor de outra
      // organização (ou desativado) precisa ser recusado aqui.
      if (dto.managerUserId && !(await isValidTeamManager(trx, dto.managerUserId))) {
        throw new BadRequestException("gestor inválido");
      }
      return trx
        .insertInto("teams")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          description: dto.description ?? null,
          manager_user_id: dto.managerUserId ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Cria a linha em `users` com `status='convite-pendente'` e uma senha temporária que força a
   * troca no primeiro acesso.
   *
   * **Não há entrega de e-mail, e isso é um fato do produto, não desta fase.** O CMCRM não tem
   * remetente de sistema: toda a saída de e-mail deste produto usa a conexão PESSOAL de um
   * usuário (`communications.service.ts` envia por `connection.username`, a caixa de quem
   * escreveu). Mandar um convite pela caixa de outra pessoa seria assinar em nome dela. Então
   * "convidar" É criar a conta, e a senha temporária volta no RETORNO desta chamada para quem
   * convidou repassar por um canal fora daqui. Era assim com o Keycloak, pelo mesmo motivo, e
   * continua sendo — ver a pendência de recuperação de senha registrada no doc 22.
   */
  async inviteUser(tenantContext: TenantContext, dto: InviteUserDto) {
    // A trava, a conferência de unicidade e a entrada usam a mesma identidade.
    const email = dto.email.trim().toLowerCase();
    // Fase 1 do doc 14: perfis passaram a ser da organização (migration 0036) — a busca por
    // slug agora é escopada por tenant, não mais um catálogo global.
    const profile = await this.permissionProfiles.findBySlug(
      tenantContext,
      dto.permissionProfileSlug,
    );
    if (!profile)
      throw new NotFoundException(`perfil de acesso '${dto.permissionProfileSlug}' não existe`);

    /**
     * A recusa de e-mail repetido em outra organização CONTINUA VALENDO na F4, por um motivo
     * novo. Antes ela existia porque `ensureUser` reaproveitava a conta do realm e o token
     * passava a carregar dois `org_id`. Agora cada linha de `users` tem credencial própria e o
     * token carrega uma organização só — mas o LOGIN recebe um e-mail e uma senha e precisa
     * descobrir a organização sozinho: duas contas com o mesmo e-mail e a mesma senha deixam a
     * entrada ambígua, e `AuthService.login` recusa as duas em vez de escolher uma.
     *
     * Recusar aqui é o que impede que esse estado seja criado pela porta da frente.
     */
    const emailEmOutraOrganizacao = new ConflictException(
      "este e-mail já pertence a outra organização desta instalação — use um endereço próprio desta organização",
    );

    const temporaryPassword = this.senhaTemporaria(
      await this.passwordPolicy.lerPolitica(tenantContext),
    );

    // CMCRM-003: a checagem acima só cobre e-mail repetido em OUTRA organização —
    // repetido na MESMA organização não tinha checagem nenhuma, então o INSERT estourava o
    // unique index (`users_email_organization_id_key`-like) e o filtro global de exceções
    // convertia em 500 genérico. Mesmo idioma de `setMasterEmail` (isUniqueViolation ->
    // ConflictException em pt-BR), só que aqui o alvo é a mesma organização.
    let row;
    try {
      row = await withTenant(this.db, tenantContext, async (trx) => {
        // SEC-1, achado 6: a mesma trava de R02/R03 e a consulta na MESMA transação do INSERT —
        // consultar antes, em outra, deixava duas criações do mesmo e-mail se cruzarem.
        await lockEmail(trx, email);
        if (
          await this.auth.emailEmUsoNaInstalacao(trx, email, {
            apenasForaDaOrganizacao: tenantContext.organizationId,
          })
        ) {
          throw emailEmOutraOrganizacao;
        }
        return (
          trx
            .insertInto("users")
            .values({
              organization_id: tenantContext.organizationId,
              email: email,
              name: dto.name,
              role: "member",
              status: "convite-pendente",
              team_id: dto.teamId ?? null,
              permission_profile_id: profile.id,
              // Fase 9 (D32): convidado nunca nasce e-mail mestre — só vira via setMasterEmail,
              // e só depois de já ser org_admin.
              is_master_email: false,
            })
            // CMCRM-002: era `.returningAll()` — a linha inteira de `users` (inclusive
            // `password_hash`, `must_change_password`, `password_changed_at`) ia para o corpo
            // da resposta HTTP. Só as colunas abaixo são necessárias: `id`/`organization_id`
            // para o `definirSenha` logo adiante, e o resto para o retorno ao chamador.
            .returning([
              "id",
              "organization_id",
              "email",
              "name",
              "role",
              "status",
              "team_id",
              "permission_profile_id",
              "is_master_email",
            ])
            .executeTakeFirstOrThrow()
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // `users_email_lower_key` (0133) é global: ele só dispara aqui para e-mail de outra organização.
        if ((error as { constraint?: string }).constraint === "users_email_lower_key") {
          throw emailEmOutraOrganizacao;
        }
        throw new ConflictException(
          "já existe um usuário com este e-mail nesta organização — convide com outro endereço ou reative o usuário existente",
        );
      }
      throw error;
    }

    /**
     * F4: a senha temporária passou a ser gravada AQUI, e não no realm. A geração não mudou uma
     * linha (`senhaTemporaria` continua montando por classe, segundo a política) — mudou o
     * DESTINO, que era o item 3 do prompt desta fase.
     *
     * Depois do INSERT e não junto dele: `definirSenha` é o caminho único por onde toda senha
     * deste produto passa (valida a política, verifica reuso, grava o histórico, carimba
     * `password_changed_at`), e ele precisa de um `users.id` que já exista. `exigirTrocaDepois:
     * true` é o que faz a temporária ser temporária — o `JwtAuthGuard` recusa tudo, menos a
     * troca, até ela ser substituída. Era o `temporary: true` da credencial do realm.
     */
    await this.auth.definirSenha(
      tenantContext,
      { id: row.id, organization_id: row.organization_id },
      temporaryPassword,
      { exigirTrocaDepois: true },
    );

    // Senha temporária só existe neste retorno (uso único, nunca persistida em texto claro
    // em lugar nenhum) — quem convida é responsável por repassá-la ao convidado por um
    // canal fora deste sistema, já que não há SMTP real configurado nesta fase.
    return { ...row, temporaryPassword };
  }

  /**
   * F4 do doc 17 (01/09/2026) — A RECUPERAÇÃO DE SENHA DESTE PRODUTO, e por que ela é esta.
   *
   * O administrador da organização gera uma senha temporária para alguém que perdeu a sua. É o
   * MESMO mecanismo do convite (mesma função de sorteio, mesma política, mesma troca obrigatória
   * no primeiro uso), e é entregue pelo mesmo canal: a senha volta no retorno da chamada, para
   * quem administra repassar.
   *
   * **Por que não há "esqueci minha senha" por e-mail.** Foi medido, não suposto: este produto
   * não tem remetente de sistema. Toda saída de e-mail do CMCRM usa a conexão PESSOAL de um
   * usuário (`communications.service.ts` envia por `connection.username`, a caixa de quem
   * escreveu; as integrações são por pessoa, ver `integration_custom_email_connections`). Um
   * fluxo de auto-serviço só teria três finais possíveis: mandar o link pela caixa de outra
   * pessoa (assinar em nome dela), gravar um token que nunca é entregue (a "metade" que o
   * prompt desta fase manda não entregar), ou mostrar o link na tela de quem pediu (que é
   * dispensar a senha). Nenhum dos três é aceitável, e o quarto — um SMTP de instalação — é
   * configuração de ambiente que o produto ainda não pergunta a ninguém.
   *
   * Fica registrado como pendência explícita no doc 22, junto do MFA. O caminho aqui é real e
   * cobre o caso todo dia: quem perde a senha fala com quem administra.
   *
   * E quem administra? Se o próprio org_admin master perder a senha, ninguém dentro do produto
   * o alcança — para ele existe `scripts/f4-senha-do-master.ts`, que roda no servidor e é a
   * única porta que não depende de outra pessoa já estar dentro.
   *
   * Revisado 19/09/2026 (ordem do dono, instalação de demonstração): `senhaInformada` é
   * OPCIONAL. Ausente, o comportamento é o de sempre — sorteia a temporária e a devolve no
   * retorno. Informada, é ela quem entra em vigor e NÃO volta no retorno (quem administra já a
   * escreveu; devolver um segredo que não precisa voltar é superfície à toa). Nos dois casos a
   * senha passa por `AuthService.definirSenha`, que já valida contra a política da organização
   * e recusa ANTES de gravar — não há aqui um segundo lugar validando composição de senha.
   */
  async redefinirSenha(tenantContext: TenantContext, userId: string, senhaInformada?: string) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") {
      throw new BadRequestException(
        "usuário removido não tem credencial — a conta foi anonimizada; convide de novo",
      );
    }
    if (target.status === "inativo") {
      // Recusa em vez de redefinir: dar senha nova a quem está desativado cria uma credencial
      // que não entra em lugar nenhum, e some do radar de quem a criou. Reative primeiro.
      throw new BadRequestException(
        "usuário desativado — reative a conta antes de redefinir a senha",
      );
    }

    const senhaEscolhidaPeloAdministrador = typeof senhaInformada === "string";
    const senha = senhaEscolhidaPeloAdministrador
      ? senhaInformada
      : this.senhaTemporaria(await this.passwordPolicy.lerPolitica(tenantContext));
    await this.auth.definirSenha(
      tenantContext,
      { id: target.id, organization_id: target.organization_id },
      senha,
      { exigirTrocaDepois: true },
    );

    /**
     * `definirSenha` já derrubou todas as sessões abertas (é o comportamento padrão dele quando
     * nenhuma sessão é preservada). É o que faz "redefinir a senha de alguém" resolver de fato o
     * caso em que a conta foi comprometida, em vez de só adicionar uma segunda credencial válida.
     *
     * A senha só entra no retorno quando foi ESTE método quem a sorteou — a que o administrador
     * escreveu ele já conhece, e devolvê-la de volta não protege ninguém.
     */
    return senhaEscolhidaPeloAdministrador
      ? { id: target.id, email: target.email, name: target.name }
      : { id: target.id, email: target.email, name: target.name, temporaryPassword: senha };
  }

  /**
   * Auto-atualização do PRÓPRIO perfil (`PATCH /users/me`, telefone/cargo — usados na
   * assinatura de e-mail). Diferente de `updateUserAssignment` (admin edita OUTRO
   * usuário): aqui resolve o alvo por e-mail do token (`ViewerEmail`), mesmo mecanismo já
   * usado por `communications.service.ts#resolveViewer`. (Até a F4 esse rodeio era obrigatório
   * porque `tenantContext.userId` carregava o `sub` do Keycloak, de outro espaço de UUID; agora
   * ele É o `users.id` e os dois caminhos dão a mesma pessoa. O e-mail continua valendo.)
   */
  async updateMyProfile(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: UpdateMyProfileDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
      return trx
        .updateTable("users")
        .set({
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.jobTitle !== undefined ? { job_title: dto.jobTitle } : {}),
        })
        .where("id", "=", user.id)
        .returning(["id", "phone", "job_title as jobTitle"])
        .executeTakeFirstOrThrow();
    });
  }

  async updateUserAssignment(
    tenantContext: TenantContext,
    userId: string,
    dto: UpdateUserAssignmentDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("users")
        .select(["id", "organization_id"])
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("usuário não encontrado");
      if (existing.organization_id !== tenantContext.organizationId) {
        throw new ForbiddenException("usuário não pertence a esta organização");
      }
      // Achado real da revisão de segurança independente da Fase 14: a FK do Postgres ignora
      // RLS, então sem esta checagem o `team_id` de outra organização era aceito em silêncio
      // (mesmo padrão de `assertCompanyInOrg`/`assertUserInOrg` em `opportunities.service.ts`).
      //
      // Fase 1 do doc 14: `permission_profiles` também passou a ter `organization_id`
      // (migration 0036), então a mesma checagem virou obrigatória para o perfil — o
      // comentário antigo ("catálogo GLOBAL, sem organização própria para validar") deixou de
      // valer, e a revisão de segurança desta fase pegou a validação faltando.
      if (dto.permissionProfileId !== undefined && dto.permissionProfileId !== null) {
        const profile = await trx
          .selectFrom("permission_profiles")
          .select("id")
          .where("id", "=", dto.permissionProfileId)
          .executeTakeFirst();
        if (!profile) throw new BadRequestException("perfil de acesso inválido");
      }
      if (dto.teamId !== undefined && dto.teamId !== null) {
        const team = await trx
          .selectFrom("teams")
          .select("id")
          .where("id", "=", dto.teamId)
          .executeTakeFirst();
        if (!team) throw new BadRequestException("equipe inválida");
      }
      return (
        trx
          .updateTable("users")
          .set({
            ...(dto.permissionProfileId !== undefined
              ? { permission_profile_id: dto.permissionProfileId }
              : {}),
            ...(dto.teamId !== undefined ? { team_id: dto.teamId } : {}),
          })
          .where("id", "=", userId)
          // Mesma classe de CMCRM-002 (achado da revisão de segurança, trilha 1b): `.returningAll()`
          // devolvia a linha inteira de `users`, inclusive `password_hash`. Nenhum chamador (backend
          // ou apps/web) lê o corpo desta resposta — `updateUserAssignment` em apps/web/src/api/
          // users-teams.ts tipa o retorno como `Promise<unknown>` e nenhuma tela usa o valor — por
          // isso a lista abaixo é só o suficiente para confirmar o resultado, nunca a linha crua.
          .returning(["id", "team_id as teamId", "permission_profile_id as permissionProfileId"])
          .executeTakeFirstOrThrow()
      );
    });
  }

  /**
   * CMCRM-001: até aqui não existia NENHUM caminho — nem UI, nem endpoint — para promover
   * alguém a `org_admin` ou rebaixar um `org_admin` existente. `inviteUser` grava sempre
   * `role: "member"`, e `setMasterEmail` exige um alvo JÁ `org_admin` (não promove). Esta é
   * a ação que faltava, restrita a `org_admin` como qualquer outra desta categoria.
   *
   * Rebaixar reusa `assertNotLastOrgAdmin` — a mesma regra de `deactivateUser`/`removeUser`:
   * a organização nunca pode ficar sem nenhum `org_admin` ativo (`convite-pendente` não conta, F4 C2).
   * Promover não tem restrição equivalente (não há "máximo de admins"). O administrador também não
   * rebaixa a si mesmo (A-NEW-02), mesmo com outros administradores na organização.
   */
  async setUserRole(tenantContext: TenantContext, userId: string, dto: SetUserRoleDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // ORDEM ÚNICA (F4, C3): trava do tenant ANTES da linha, como em R06, R16 e no desligamento.
      // Linha primeiro e trava depois formava AB-BA com R06 (tenant → linha): `deadlock detected`.
      await lockOrganizationAdmins(trx, tenantContext.organizationId);
      const target = await trx
        .selectFrom("users")
        .select(["id", "role", "status", "organization_id", "is_master_email"])
        .where("id", "=", userId)
        .forUpdate()
        .executeTakeFirst();
      if (!target) throw new NotFoundException("usuário não encontrado");
      if (target.organization_id !== tenantContext.organizationId) {
        throw new ForbiddenException("usuário não pertence a esta organização");
      }
      if (target.role === dto.role) {
        return { id: target.id, role: target.role };
      }
      if (dto.role === "member") {
        // A-NEW-02 (dono, 06/12/2026): o administrador não rebaixa a si mesmo, como não desativa
        // nem remove a si mesmo (`assertNotSelf`). Quem quiser abdicar pede a outro administrador.
        // Não usa `assertNotSelf` de propósito: aquele é fail-closed sem ator, e `setUserRole`
        // também roda sem ator (testes, CMIaM); aqui a recusa só dispara com ator igual ao alvo.
        if (tenantContext.actorUserId && tenantContext.actorUserId === target.id) {
          throw new BadRequestException(
            "não é possível rebaixar a si mesmo — peça a outro administrador da organização",
          );
        }
        // O CHECK de users_master_email_per_org (migration 0064) exige is_master_email=false
        // OU role='org_admin' — rebaixar o e-mail mestre sem desligar o flag estouraria essa
        // constraint como 500 genérico em vez de uma recusa legível.
        if (target.is_master_email) {
          throw new BadRequestException(
            "este usuário é o e-mail mestre da organização — defina outro mestre antes de rebaixá-lo",
          );
        }
        await this.assertNotLastOrgAdmin(trx, target);
      }
      return trx
        .updateTable("users")
        .set({ role: dto.role })
        .where("id", "=", userId)
        .returning(["id", "role"])
        .executeTakeFirstOrThrow();
    });
  }

  // ---------------------------------------------------------------------------------------
  // Ciclo de vida de usuário (Fase 1 do doc 14 — bloqueador de produção nº 1)
  // ---------------------------------------------------------------------------------------

  /**
   * Desativa um usuário: marca `inativo` (o `JwtAuthGuard` recusa token já emitido a partir deste
   * instante), derruba as sessões abertas e, se pedido, reatribui a carteira inteira para outro
   * usuário ativo.
   *
   * ORDEM (F4 do CMIaM, C2 — a mesma de R06, doc 03): trava do tenant → validação → grava inativo →
   * COMMIT → só então revoga as sessões. Antes, as sessões caíam ANTES da transação e uma recusa
   * de último administrador (ou de banco) já tinha deslogado quem continuava ativo. Agora a recusa
   * não muda nada, nem as sessões. É seguro revogar depois do commit porque o guard recusa conta
   * inativa na requisição seguinte (`jwt-auth.guard.ts`) e `refresh()` também; se a revogação
   * falhar depois do commit, o administrador repete e a conta (já inativa) tem as sessões
   * derrubadas de novo — por isso o repasse é validado ANTES (`assertReassignDestination`): recusa
   * previsível de destino nem abre a transação.
   *
   * ÚLTIMO ADMINISTRADOR: só conta `ativo` (convite-pendente não: quem nunca entrou não
   * administra), a mesma contagem de R06 (`last-admin.ts`), sob a mesma trava.
   *
   * CONTA MESTRE (D-6): desligar o titular do e-mail mestre derruba as sessões, MANTÉM a conta,
   * não repassa nada, alerta os administradores e responde `masterTransferRequired`. A saída só se
   * conclui depois que um administrador indica o novo titular (`POST /users/:id/master`).
   *
   * O repasse local continua tudo ou nada com as oito colunas de sempre (`reassignPortfolio`); o
   * repasse por tipo, ampliado, é do desligamento por máquina (R06, `handover-items.ts`).
   *
   * O cuidado de escopo que existia aqui deixou de ser necessário, e vale dizer por quê: a conta
   * do Keycloak era GLOBAL do realm, então desabilitá-la a partir de um tenant tirava o acesso
   * da pessoa em todos os outros — daí `detachUserFromOrganization` e seus dois modos. Agora a
   * credencial é a linha de `users`, que já é por organização: desativar aqui não alcança
   * nenhuma outra, por construção. É o mesmo achado de segurança, resolvido pelo modelo em vez
   * de por um caso especial.
   */
  async deactivateUser(
    tenantContext: TenantContext,
    userId: string,
    dto: { reassignToUserId?: string; reason?: string },
    viewerEmail?: string,
  ) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") {
      throw new BadRequestException("usuário removido não pode ser desativado");
    }
    if (target.status === "inativo") {
      throw new BadRequestException("usuário já está desativado");
    }
    await this.assertNotSelf(tenantContext, target, "desativar");
    // ANTES de abrir a transação: uma recusa de permissão ou de destino não faz nada.
    if (dto.reassignToUserId) {
      await this.assertCanReassignPortfolio(tenantContext, viewerEmail);
      await this.precheckReassignDestination(tenantContext, userId, dto.reassignToUserId);
    }

    const outcome = await withTenant(this.db, tenantContext, async (trx) => {
      await lockOrganizationAdmins(trx, target.organization_id);
      // Relê SOB a trava: o que o precheck viu pode ter mudado (outro desligamento, nova mestre).
      const current = await trx
        .selectFrom("users")
        .select(["id", "role", "status", "is_master_email", "organization_id"])
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!current) throw new NotFoundException("usuário não encontrado");
      if (current.status === "removido") {
        throw new BadRequestException("usuário removido não pode ser desativado");
      }
      if (current.status === "inativo") throw new BadRequestException("usuário já está desativado");
      await this.recusarContaGeridaPeloCmiam(
        trx,
        current.organization_id,
        userId,
        "Esta conta é gerida pelo CMIaM: desative o usuário no CMIaM.",
      );

      if (current.is_master_email) {
        await alertarAdministradores(trx, current.organization_id, {
          title: "Titular do e-mail mestre desligado",
          body: `Foi pedido o desligamento da conta ${userId}, titular do e-mail mestre. As sessões dela foram encerradas, a conta foi mantida e nada foi repassado. Indique o novo titular para concluir.`,
          sourceTable: "users",
          sourceId: userId,
        });
        return { masterRetained: true as const };
      }

      await this.assertNotLastOrgAdmin(trx, current);
      const reassigned = dto.reassignToUserId
        ? await this.reassignPortfolio(trx, userId, dto.reassignToUserId)
        : null;

      const row = await trx
        .updateTable("users")
        .set({
          status: "inativo",
          deactivated_at: new Date().toISOString(),
          deactivated_by_user_id: tenantContext.actorUserId ?? null,
          deactivation_reason: dto.reason ?? null,
        })
        .where("id", "=", userId)
        .returning([
          "id",
          "name",
          "email",
          "status",
          "deactivated_at as deactivatedAt",
          "deactivation_reason as deactivationReason",
        ])
        .executeTakeFirstOrThrow();
      // P07 NA MESMA transação do efeito: sem o desligamento não há evento, e sem o evento não há
      // desligamento. Só ids e códigos (o texto livre do motivo é dado pessoal em potencial).
      await enqueueProductEvent(trx, {
        organizationId: current.organization_id,
        eventType: "local_deactivation",
        localUserId: userId,
        actorLocalUserId: tenantContext.actorUserId ?? null,
        payload: { handover: dto.reassignToUserId !== undefined },
      });
      return { masterRetained: false as const, row, reassigned };
    });

    // Depois do commit: se esta chamada falhar, a conta já está inativa e o administrador repete.
    await this.auth.revogarSessoesDoUsuario(userId, "desativacao");

    if (outcome.masterRetained) {
      return {
        id: target.id,
        name: target.name,
        email: target.email,
        status: target.status,
        deactivatedAt: null,
        deactivationReason: null,
        sessoesRevogadas: true,
        reassigned: null,
        masterRetained: true,
        masterTransferRequired: true,
      };
    }
    return {
      ...outcome.row,
      // F4: o nome do campo mudou junto com o mecanismo. `keycloakSessionRevoked` afirmava algo
      // sobre um sistema que este produto já não usa; manter o nome antigo apontando para
      // outro efeito seria pior do que renomear (`apps/web/src/api/users-teams.ts` acompanha).
      sessoesRevogadas: true,
      reassigned: outcome.reassigned,
    };
  }

  /**
   * Desfaz a desativação: volta o status. Não reverte reatribuição.
   *
   * F4: não há mais "reabilitar a conta lá fora" — `users.status` É o interruptor, e a senha
   * continua sendo a mesma que a pessoa tinha (o hash nunca foi apagado na desativação; só na
   * remoção, que é terminal). Quem foi desativado e voltou entra com a senha de antes.
   */
  /**
   * No modo `managed`, a conta VINCULADA ao CMIaM só é desativada, removida ou reativada lá (o CMIaM
   * é a fonte do estado dela; ordem do dono, 22/12/2026); a conta LOCAL, que o CMIaM não conhece,
   * continua sendo tratada aqui pelo administrador da organização (CRM-L14, 20b). Fora do modo
   * `managed` nada muda. As rotas de máquina (R06, R19) não passam por aqui.
   */
  private async recusarContaGeridaPeloCmiam(
    trx: Transaction<Database>,
    organizationId: string,
    userId: string,
    message: string,
  ): Promise<void> {
    const integration = await trx
      .selectFrom("iam_integration")
      .select("integration_mode")
      .where("organization_id", "=", organizationId)
      .executeTakeFirst();
    if (integration?.integration_mode !== "managed") return;
    const link = await trx
      .selectFrom("iam_account_link")
      .select("account_link_id")
      .where("organization_id", "=", organizationId)
      .where("local_user_id", "=", userId)
      .executeTakeFirst();
    if (link) {
      throw new ConflictException({ statusCode: 409, code: "MANAGED_BY_CMIAM", message });
    }
  }

  async reactivateUser(tenantContext: TenantContext, userId: string) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") {
      throw new BadRequestException(
        "usuário removido não pode ser reativado — a conta de identidade foi apagada e os dados pessoais anonimizados; convide de novo",
      );
    }
    if (target.status !== "inativo") {
      throw new BadRequestException("usuário não está desativado");
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      await this.recusarContaGeridaPeloCmiam(
        trx,
        target.organization_id,
        userId,
        "Esta conta é gerida pelo CMIaM: reative o usuário no CMIaM. Contas locais, sem vínculo, são reativadas aqui.",
      );
      const row = await trx
        .updateTable("users")
        .set({
          status: "ativo",
          deactivated_at: null,
          deactivated_by_user_id: null,
          deactivation_reason: null,
        })
        .where("id", "=", userId)
        .returning(["id", "name", "email", "status"])
        .executeTakeFirstOrThrow();
      // A origem do desligamento acaba com a reativação (`iam_event_outbox` é quem a guarda).
      await clearLocalDeactivation(trx, target.organization_id, userId);
      return row;
    });
  }

  /**
   * A eliminação já vale quando a trilha é purgada (passo fora da transação, pelo worker). Se o worker
   * estiver fora, a resposta diz isso em vez de um 500 genérico: repetir a eliminação refaz só este passo.
   */
  private async purgeTrail(
    organizationId: string,
    userId: string,
    scope?: { accountLinkId?: string | null; externalId?: string | null; adiada?: boolean },
  ) {
    try {
      return await this.auditPurger.purge(organizationId, userId, scope);
    } catch {
      throw new ServiceUnavailableException(
        "os dados pessoais da conta foram eliminados, mas a trilha de auditoria ainda não pôde ser apagada — repita a eliminação para concluir",
      );
    }
  }

  /** Repetir a eliminação é seguro (R19: `unchanged`): refaz só a trilha, único passo fora da transação. */
  private async erasureUnchanged(target: { id: string; organization_id: string }, adiada = false) {
    const trail = await this.purgeTrail(
      target.organization_id,
      target.id,
      adiada ? { adiada } : undefined,
    );
    return {
      id: target.id,
      status: "removido" as const,
      unchanged: true as const,
      auditEntriesDeleted: trail.auditEntriesDeleted,
    };
  }

  /** O que a remoção não vai alcançar, dito antes de confirmar. Só leitura. */
  async previaDaRemocao(tenantContext: TenantContext, userId: string) {
    const target = await this.loadTargetUser(tenantContext, userId);
    return withTenant(this.db, tenantContext, async (trx) => {
      const homonimos = await contarHomonimosDoUsuario(trx, target.organization_id, userId);
      const titular = await trx
        .selectFrom("users")
        .select(["name", "email", "phone"])
        .where("id", "=", userId)
        .executeTakeFirstOrThrow();
      const contatos = await separarContatos(trx, target.organization_id, {
        id: userId,
        nome: titular.name,
        emails: [titular.email],
        telefones: titular.phone ? [titular.phone] : [],
      });
      const semDono = [
        ...contatos.emailsEmDuvida.map((v) => identificaContato("email", v)),
        ...contatos.telefonesEmDuvida.map((v) => identificaContato("telefone", v)),
      ];
      const compartilhado = semDono.includes(true);
      const demandas = await contarDemandasQueCitam(trx, target.organization_id, {
        emails: contatos.emails,
        phones: contatos.telefones,
        names: homonimos > 0 ? [] : [titular.name],
      });
      const recusa = await recusaPorVolume(trx, target.organization_id, {
        emails: contatos.emails,
        phones: contatos.telefones,
        doubtEmails: contatos.emailsEmDuvida,
        doubtPhones: contatos.telefonesEmDuvida,
        names: homonimos > 0 ? [] : [titular.name],
        doubtNames: homonimos > 0 ? [titular.name] : [],
      });
      return {
        recusa,
        podeFicar: [
          ...(homonimos > 0
            ? [
                "O nome não será trocado nos textos: há outro cadastro com o mesmo nome. Só e-mail e telefone saem; revise à mão.",
              ]
            : []),
          ...(semDono.includes(false)
            ? [
                "E-mail ou telefone incompleto (ramal, por exemplo) não identifica uma pessoa só e não será trocado nos textos; revise à mão.",
              ]
            : []),
          ...(compartilhado
            ? [
                "O e-mail ou telefone que outro cadastro ativo também tem não será trocado nos textos; revise à mão.",
              ]
            : []),
          ...(demandas > 0 ? [avisoDeDemandas(demandas)] : []),
        ],
      };
    });
  }

  /**
   * Remoção terminal (F4, C5: é a eliminação local de R19 — o núcleo `eraseUserAccount` é o mesmo da
   * rota de máquina, e apaga o `iam_*` da conta na mesma transação; recusa a conta mestre e o último
   * administrador; grava `local_erasure` em P07 e purga a trilha por titular depois do commit).
   * Apaga a CREDENCIAL (hash da senha e histórico de reuso inteiro), derruba
   * as sessões, reatribui a carteira e substitui os dados pessoais da linha por marcadores,
   * mantendo `users.id` vivo — é FK de ~20 colunas de
   * histórico (`created_by_user_id`, `audit_log.actor_user_id`…), e um DELETE real
   * transformaria toda a trilha de "quem fez o quê" em `null`. O e-mail anonimizado carrega o
   * próprio id porque `users_org_email_key` continua valendo (migration 0037).
   */
  async removeUser(
    tenantContext: TenantContext,
    userId: string,
    dto: { reassignToUserId?: string },
    viewerEmail?: string,
  ) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") {
      // Repetir o pedido não pode dizer "feito" com a troca do nome ainda aberta.
      const aberta = await withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("erasure_text_jobs")
          .select("id")
          .where("subject_kind", "=", "usuario")
          .where("subject_id", "=", userId)
          .where("status", "<>", "concluido")
          .executeTakeFirst(),
      );
      if (aberta) await iniciarLimpezaDeTexto(target.organization_id, aberta.id);
      // Com a troca aberta, a ocultação é do worker: repetir responde logo e não abre outro trabalho.
      return {
        ...(await this.erasureUnchanged(target, Boolean(aberta))),
        textoJobId: aberta?.id ?? null,
      };
    }
    await this.assertNotSelf(tenantContext, target, "remover");
    if (target.is_master_email) throw masterEmailProtected();
    if (dto.reassignToUserId) {
      await this.assertCanReassignPortfolio(tenantContext, viewerEmail);
      await this.precheckReassignDestination(tenantContext, userId, dto.reassignToUserId);
    }

    // Ordem única (plano F4, regra 3): trava → validação → efeito, numa transação. Uma recusa não muda
    // nada, nem as sessões: elas só caem DEPOIS do commit (a conta removida já não passa no guard).
    const outcome = await withTenant(this.db, tenantContext, async (trx) => {
      await lockOrganizationAdmins(trx, target.organization_id);
      const current = await trx
        .selectFrom("users")
        .select(["id", "role", "status", "is_master_email", "organization_id"])
        .where("id", "=", userId)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw new NotFoundException("usuário não encontrado");
      if (current.status === "removido") return { already: true as const };
      await this.recusarContaGeridaPeloCmiam(
        trx,
        current.organization_id,
        userId,
        "Esta conta é gerida pelo CMIaM: remova o usuário no CMIaM.",
      );
      if (current.is_master_email) throw masterEmailProtected();
      await this.assertNotLastOrgAdmin(trx, current);
      const reassigned = dto.reassignToUserId
        ? await this.reassignPortfolio(trx, userId, dto.reassignToUserId)
        : null;
      const row = await eraseUserAccount(trx, {
        organizationId: current.organization_id,
        userId,
        actorUserId: tenantContext.actorUserId ?? null,
        replacementManagerId: dto.reassignToUserId ?? null,
      });
      // D-15: a eliminação local NÃO elimina no outro produto, só AVISA o CMIaM (P07), na mesma transação.
      await enqueueProductEvent(trx, {
        organizationId: current.organization_id,
        eventType: "local_erasure",
        localUserId: userId,
        actorLocalUserId: tenantContext.actorUserId ?? null,
      });
      return { already: false as const, row, reassigned };
    });
    if (outcome.already) {
      // Perdeu a corrida: com a troca aberta, a ocultação é do worker, no fim dela.
      const aberta = await withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("erasure_text_jobs")
          .select("id")
          .where("subject_id", "=", userId)
          .where("status", "<>", "concluido")
          .executeTakeFirst(),
      );
      return this.erasureUnchanged(target, Boolean(aberta));
    }

    await this.auth.revogarSessoesDoUsuario(userId, "desativacao");
    // Fora da transação de propósito: as linhas de `audit_log` só existem depois do commit. Se
    // falhar, a eliminação já vale e repetir a chamada refaz só este passo.
    // SEC-2, achado 5: eliminação completa — o vínculo que saiu entra na purga da trilha.
    const { accountLinkId, externalId, textoJobId, ...row } = outcome.row;
    if (textoJobId) await iniciarLimpezaDeTexto(target.organization_id, textoJobId);
    const trail = await this.purgeTrail(target.organization_id, userId, {
      accountLinkId,
      externalId,
      ...(textoJobId ? { adiada: true } : {}),
    });

    return {
      ...row,
      credencialApagada: true,
      textoJobId,
      reassigned: outcome.reassigned,
      auditEntriesDeleted: trail.auditEntriesDeleted,
    };
  }

  /**
   * Reatribuir a carteira move `companies.owner_user_id` em massa — é trocar o responsável de
   * contas que já têm responsável, então exige a MESMA `companies.owner.reassign` que
   * `CompaniesService.update` (obra 1, regra do dono 16/11/2026). `hasCapability` abre o próprio
   * `withTenant`: por isso roda ANTES da transação de quem chama. Sem `viewerEmail` a resposta é
   * "não pode" (fail-closed). Hoje só o `OrgAdminGuard` chega aqui e `org_admin` passa sempre;
   * a checagem existe para a regra não depender de qual guard está na frente do método.
   */
  private async assertCanReassignPortfolio(tenantContext: TenantContext, viewerEmail?: string) {
    const allowed = viewerEmail
      ? await hasCapability(this.db, tenantContext, viewerEmail, "companies.owner.reassign")
      : false;
    if (!allowed) {
      throw new ForbiddenException(
        "reatribuir a carteira exige a permissão de trocar o responsável das contas",
      );
    }
  }

  /**
   * Regra única do destino da reatribuição, usada na pré-validação (antes de revogar sessão) e
   * dentro da transação de `reassignPortfolio`. Mesma regra de `assertOwnerAssignable`
   * (companies/owner-assignable.ts): dono é usuário ATIVO desta organização (a leitura roda com
   * RLS, então usuário de outro tenant nem aparece). `convite-pendente` deixou de valer como
   * destino — nunca entrou no login.
   */
  private async assertReassignDestination(
    trx: Transaction<Database>,
    fromUserId: string,
    toUserId: string,
  ) {
    const destination = await trx
      .selectFrom("users")
      .select(["id", "status"])
      .where("id", "=", toUserId)
      .executeTakeFirst();
    if (!destination) throw new BadRequestException("usuário de destino não encontrado");
    if (destination.status !== "ativo") {
      throw new BadRequestException("usuário de destino precisa estar ativo");
    }
    if (fromUserId === toUserId) {
      throw new BadRequestException("origem e destino da reatribuição são o mesmo usuário");
    }
  }

  /**
   * Leitura prévia do destino, em `withTenant` próprio, ANTES de `revogarSessoesDoUsuario`: uma
   * recusa de destino não pode ter cortado o acesso de quem continua ativo. Heurística, sem
   * lock: quem decide é `reassignPortfolio`, dentro da transação.
   */
  private async precheckReassignDestination(
    tenantContext: TenantContext,
    fromUserId: string,
    toUserId: string,
  ) {
    await withTenant(this.db, tenantContext, (trx) =>
      this.assertReassignDestination(trx, fromUserId, toUserId),
    );
  }

  /**
   * Move a carteira de um usuário para outro. São as 7 colunas de responsabilidade real do
   * schema — as demais FKs para `users` são histórico (`created_by_user_id`, autor de
   * mensagem, ator de auditoria) e **não** devem migrar: reescrevê-las falsificaria o
   * passado.
   */
  private async reassignPortfolio(
    trx: Transaction<Database>,
    fromUserId: string,
    toUserId: string,
  ): Promise<Record<string, number>> {
    await this.assertReassignDestination(trx, fromUserId, toUserId);

    // `updated_at` dessas tabelas é escrito por trigger de banco (tipo `never` no update do
    // Kysely) — reatribuir dono NÃO reescreve a data de atualização à mão.
    const now = new Date().toISOString();
    const count = (result: { numUpdatedRows: bigint }) => Number(result.numUpdatedRows);

    const companies = await trx
      .updateTable("companies")
      .set({ owner_user_id: toUserId })
      .where("owner_user_id", "=", fromUserId)
      .executeTakeFirst();
    const people = await trx
      .updateTable("people")
      .set({ owner_user_id: toUserId })
      .where("owner_user_id", "=", fromUserId)
      .executeTakeFirst();
    // CRM-VIDEO3: empresa sem responsável acompanha a oportunidade que muda de mãos.
    const empresasDasOportunidades = (
      await trx
        .selectFrom("opportunities")
        .select("company_id")
        .distinct()
        .where("owner_user_id", "=", fromUserId)
        .execute()
    ).map((r) => r.company_id);
    const opportunities = await trx
      .updateTable("opportunities")
      .set({ owner_user_id: toUserId })
      .where("owner_user_id", "=", fromUserId)
      .executeTakeFirst();
    await empresaAcompanhaDono(trx, empresasDasOportunidades, toUserId);
    const presales = await trx
      .updateTable("opportunities")
      .set({ presales_user_id: toUserId })
      .where("presales_user_id", "=", fromUserId)
      .executeTakeFirst();
    const leads = await trx
      .updateTable("leads")
      .set({ owner_user_id: toUserId })
      .where("owner_user_id", "=", fromUserId)
      .executeTakeFirst();
    const tasks = await trx
      .updateTable("tasks")
      .set({ assignee_user_id: toUserId })
      .where("assignee_user_id", "=", fromUserId)
      .executeTakeFirst();
    const communications = await trx
      .updateTable("communications")
      .set({ assignee_user_id: toUserId })
      .where("assignee_user_id", "=", fromUserId)
      .executeTakeFirst();
    const teams = await trx
      .updateTable("teams")
      .set({ manager_user_id: toUserId, updated_at: now })
      .where("manager_user_id", "=", fromUserId)
      .executeTakeFirst();

    return {
      companies: count(companies),
      people: count(people),
      opportunities: count(opportunities),
      opportunitiesPresales: count(presales),
      leads: count(leads),
      tasks: count(tasks),
      communications: count(communications),
      teamsManaged: count(teams),
    };
  }

  private async loadTargetUser(tenantContext: TenantContext, userId: string) {
    const user = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("users")
        .select(["id", "email", "name", "role", "status", "organization_id", "is_master_email"])
        .where("id", "=", userId)
        .executeTakeFirst(),
    );
    if (!user) throw new NotFoundException("usuário não encontrado");
    // RLS já filtra por tenant; a checagem explícita mantém o mesmo padrão defensivo de
    // `updateUserAssignment` (achado da revisão de segurança da Fase 14).
    if (user.organization_id !== tenantContext.organizationId) {
      throw new ForbiddenException("usuário não pertence a esta organização");
    }
    return user;
  }

  /** Um administrador não desliga a si mesmo — seria o caminho mais curto para trancar a organização fora dela mesma. */
  private async assertNotSelf(
    tenantContext: TenantContext,
    target: { id: string },
    action: string,
  ): Promise<void> {
    // Fail-closed: sem `actorUserId` não há como saber se o alvo é o próprio autor, e a
    // proteção contra auto-desligamento sumiria em silêncio (achado da revisão de segurança
    // desta fase). `actorUserId` só falta quando o e-mail do token não resolve para um
    // `users.id` — situação em que uma ação administrativa irreversível não deveria seguir.
    if (!tenantContext.actorUserId) {
      throw new BadRequestException(
        "não foi possível identificar quem está executando a ação — refaça o login e tente de novo",
      );
    }
    if (tenantContext.actorUserId === target.id) {
      throw new BadRequestException(`não é possível ${action} a si mesmo`);
    }
  }

  /**
   * Nem o último administrador ativo — a organização ficaria sem ninguém capaz de administrar,
   * e não há endpoint para promover alguém a `org_admin` (a recuperação seria manual no banco).
   *
   * Roda DENTRO da transação que desliga o usuário.
   *
   * Ressalva da revisão de segurança (QA F2, U-CRMA-01), em DUAS voltas:
   * 1ª volta: a versão original dava `for update` só nas linhas "remanescentes"
   * (`id != target.id`) — com dois admins A e B, a desativação de A trava a linha de B e a de
   * B trava a linha de A: conjuntos DISJUNTOS, sem contenção nenhuma entre as duas transações.
   * As duas liam a outra como remanescente e passavam juntas, zerando a organização.
   * 2ª volta: travar o AGREGADO inteiro (`for update` em TODOS os `org_admin` da organização,
   * sem excluir o alvo) parecia fechar a lacuna, mas reabriu outra: quem chama já trava a
   * PRÓPRIA linha do alvo antes de entrar aqui (`setUserRole`/`loadTargetUser`) — a
   * desativação de A já chega com A travada e tenta travar {A,B}; a de B já chega com B
   * travada e tenta travar {A,B}. A trava A e quer B; B trava B e quer A — AB-BA, Postgres
   * devolve `deadlock detected` em vez de recusar com a mensagem certa (medido rodando o
   * teste de corrida abaixo).
   * Conserto final: `pg_advisory_xact_lock` por `organization_id` — um recurso ÚNICO (não uma
   * linha de tabela), pedido ANTES de contar. As duas transações só disputam ESSE lock; nenhuma
   * delas precisa da linha que a outra já tem, então não há ciclo possível — a segunda
   * simplesmente espera a primeira comitar e só então conta de novo, já com o estado real.
   */
  private async assertNotLastOrgAdmin(
    trx: Transaction<Database>,
    target: { id: string; role: string; status?: string; organization_id: string },
  ): Promise<void> {
    // Só um administrador ATIVO sai da contagem: desligar quem nunca entrou (`convite-pendente`)
    // não tira ninguém que administre.
    if (target.role !== "org_admin" || (target.status !== undefined && target.status !== "ativo")) {
      return;
    }
    // Advisory lock por organização ANTES de contar — ver o comentário do método acima para
    // por que um recurso único substitui o `for update` (de uma linha ou de todas): nenhuma
    // das duas transações concorrentes precisa de uma linha que a outra já tem, só deste
    // mesmo lock, então elas serializam, nunca formam ciclo. Transaction-level (libera só no
    // commit/rollback, sem lock de tabela/linha dedicado — mesmo padrão de
    // `organizations.service.ts` no bootstrap, aqui com chave por `organization_id` em vez de
    // uma constante fixa, porque o recurso disputado é por tenant, não global). A definição de
    // "administrador que conta" e a chave são de `last-admin.ts`, a mesma de R06 e R16.
    await lockOrganizationAdmins(trx, target.organization_id);
    if (!(await existsOtherActiveAdmin(trx, target.organization_id, target.id))) {
      throw new BadRequestException(
        "esta organização ficaria sem nenhum administrador ativo — promova outro usuário a administrador antes",
      );
    }
  }

  // ---------------------------------------------------------------------------------------
  // E-mail mestre por tenant (Fase 9 do doc 14, D32) — quem é responsável por gerenciar a
  // instalação. Reaproveita o 'role'=org_admin já existente (CHECK na migration 0064): não
  // é um nível de permissão novo, é um marcador de responsabilidade sobre um admin que já
  // existe. NÃO tem relação com a regra de exclusividade de e-mail por instalação (que na F4
  // passou a ser `AuthService.emailJaUsadoEmOutraOrganizacao`, sobre o Postgres, em vez de
  // 'countUserOrganizations' no realm) — essa regra continua valendo para toda conta, inclusive
  // o e-mail mestre; ver o relatório de fechamento da fase para o raciocínio completo de por que
  // essa exceção NÃO foi implementada.
  // ---------------------------------------------------------------------------------------

  /**
   * Designa o e-mail mestre da organização. Alvo precisa ser 'org_admin' ATIVO — convite pendente é
   * recusado, porque não conta como administrador (F4, C3). O CHECK da migration 0064 já recusaria
   * 'role' diferente; a validação aqui devolve um erro legível em vez de estourar a constraint. Idempotente: chamar de
   * novo com quem já é mestre não muda nada. Atômico: desliga o mestre anterior e liga o
   * novo na mesma transação — o índice único parcial ('users_master_email_per_org') não
   * permite os dois 'true' ao mesmo tempo.
   */
  async setMasterEmail(tenantContext: TenantContext, userId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // Mesma trava por tenant das demais rotas de administrador: o alvo não muda de estado (R06,
      // troca de papel) entre a leitura e a gravação.
      await lockOrganizationAdmins(trx, tenantContext.organizationId);
      const target = await trx
        .selectFrom("users")
        .select(["id", "role", "status", "is_master_email", "organization_id"])
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!target) throw new NotFoundException("usuário não encontrado");
      if (target.organization_id !== tenantContext.organizationId) {
        throw new ForbiddenException("usuário não pertence a esta organização");
      }
      if (target.role !== "org_admin") {
        throw new BadRequestException(
          "e-mail mestre precisa ser um Administrador da Organização — atribua o perfil antes",
        );
      }
      // `convite-pendente` não conta como administrador (quem nunca entrou não administra; F4, C3):
      // o titular do e-mail mestre precisa ser um administrador ativo.
      if (target.status !== "ativo") {
        throw new BadRequestException("e-mail mestre precisa ser um usuário ativo");
      }
      if (target.is_master_email) {
        return { id: target.id, isMasterEmail: true };
      }

      await trx
        .updateTable("users")
        .set({ is_master_email: false })
        .where("organization_id", "=", tenantContext.organizationId)
        .where("is_master_email", "=", true)
        .execute();

      try {
        const row = await trx
          .updateTable("users")
          .set({ is_master_email: true })
          .where("id", "=", userId)
          .returning(["id"])
          .executeTakeFirstOrThrow();
        return { id: row.id, isMasterEmail: true };
      } catch (error) {
        // Achado Médio da revisão de segurança desta fase: duas chamadas concorrentes a
        // este método (hoje impossível na prática — não existe um segundo `org_admin`
        // candidato — mas o índice único parcial `users_master_email_per_org` protege o
        // dado mesmo assim) colidiriam nesse índice sem mensagem legível; sem este catch,
        // o filtro global devolveria 500 genérico em vez do 409 real.
        if (isUniqueViolation(error)) {
          throw new ConflictException(
            "outro usuário já foi definido como e-mail mestre nesse meio-tempo — tente de novo",
          );
        }
        throw error;
      }
    });
  }

  // ---------------------------------------------------------------------------------------
  // Ciclo de vida de equipe (Fase 1 do doc 14 — antes só existia criar)
  // ---------------------------------------------------------------------------------------

  async updateTeam(
    tenantContext: TenantContext,
    teamId: string,
    dto: { name?: string; description?: string | null; managerUserId?: string | null },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("teams")
        .select("id")
        .where("id", "=", teamId)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("equipe não encontrada");

      if (dto.managerUserId && !(await isValidTeamManager(trx, dto.managerUserId))) {
        // A FK do Postgres ignora RLS (vínculo cross-tenant) e um gestor desativado não assume equipe.
        throw new BadRequestException("gestor inválido");
      }

      return trx
        .updateTable("teams")
        .set({
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.managerUserId !== undefined ? { manager_user_id: dto.managerUserId } : {}),
          updated_at: new Date().toISOString(),
        })
        .where("id", "=", teamId)
        .returning([
          "id",
          "name",
          "description",
          "manager_user_id as managerUserId",
          "is_active as isActive",
        ])
        .executeTakeFirstOrThrow();
    });
  }

  /** Desativar não esconde histórico: só tira a equipe das listas de atribuição (idioma de `stages.is_active`). */
  async setTeamActive(tenantContext: TenantContext, teamId: string, isActive: boolean) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("teams")
        .select("id")
        .where("id", "=", teamId)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("equipe não encontrada");
      return trx
        .updateTable("teams")
        .set({ is_active: isActive, updated_at: new Date().toISOString() })
        .where("id", "=", teamId)
        .returning(["id", "name", "is_active as isActive"])
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Excluir equipe é permitido só quando ninguém depende dela. `users.team_id` tem
   * `ON DELETE SET NULL`, então o Postgres aceitaria apagar e silenciosamente desvincular
   * todo mundo — recusar aqui, com contagem no erro, é a diferença entre uma decisão
   * consciente do admin e uma perda de vínculo que ninguém percebe. O mesmo vale para as metas de
   * venda (`sales_targets.team_id`, `ON DELETE CASCADE`): a exclusão é recusada enquanto existir
   * alguma, em vez de apagar o histórico (ver `countTeamSalesTargets`). A linha da equipe fica
   * travada durante a decisão, para uma meta criada em paralelo não ser apagada pela cascata.
   */
  async deleteTeam(tenantContext: TenantContext, teamId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await lockTeamRow(trx, teamId);
      if (!existing) throw new NotFoundException("equipe não encontrada");

      const members = await countTeamMembers(trx, teamId);
      if (members > 0) {
        throw new ConflictException(
          `equipe com ${members} usuário(s) vinculado(s) — mova essas pessoas para outra equipe (ou desative a equipe) antes de excluir`,
        );
      }
      const targets = await countTeamSalesTargets(trx, teamId);
      if (targets > 0) {
        throw new ConflictException(
          `equipe com ${targets} meta(s) de venda — a exclusão apagaria o histórico de metas; desative a equipe em vez de excluí-la`,
        );
      }

      await trx.deleteFrom("teams").where("id", "=", teamId).execute();
      return { id: teamId, deleted: true };
    });
  }
}

/** Código de violação de unicidade do Postgres (23505) — usado por `setMasterEmail`. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "23505"
  );
}

/** Eliminação (R19 e local): a conta que responde pela instalação não é eliminada (doc 03, `MASTER_EMAIL_PROTECTED`). */
function masterEmailProtected(): BadRequestException {
  return new BadRequestException({
    code: "MASTER_EMAIL_PROTECTED",
    message:
      "esta conta é a titular do e-mail mestre da organização — defina outro titular antes de eliminar os dados dela",
  });
}
