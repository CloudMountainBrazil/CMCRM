import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
// doc 10 §6 item 1 (achado da Fase 0): @Inject() explícito em todo construtor Nest.
import { randomInt } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { KeycloakAdminService } from "../identity/infrastructure/keycloak-admin.service.js";
import { PermissionProfilesService } from "../permissions/permission-profiles.service.js";
import { PasswordPolicyService } from "../password-policy/password-policy.service.js";
import {
  violacoesDaPolitica,
  mensagemDeViolacao,
  type PoliticaDeSenha,
} from "../password-policy/password-policy.core.js";
import type { CreateTeamDto } from "./dto/create-team.dto.js";
import type { InviteUserDto } from "./dto/invite-user.dto.js";
import type { UpdateMyProfileDto } from "./dto/update-my-profile.dto.js";
import type { UpdateUserAssignmentDto } from "./dto/update-user-assignment.dto.js";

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
    @Inject(KeycloakAdminService) private readonly keycloakAdmin: KeycloakAdminService,
    @Inject(PermissionProfilesService)
    private readonly permissionProfiles: PermissionProfilesService,
    // F3 do doc 17: a senha temporária do convite passa a ser montada segundo a política da
    // organização — é a única senha que este produto gera hoje.
    @Inject(PasswordPolicyService)
    private readonly passwordPolicy: PasswordPolicyService,
  ) {}

  /**
   * F3 do doc 17 (01/09/2026) — a senha temporária do convite, montada PARA CABER NA POLÍTICA.
   *
   * O que havia aqui era `randomUUID()`: 36 caracteres, mas hexadecimal minúsculo com hifens —
   * nenhuma letra maiúscula, nunca. Numa organização cuja política exige maiúscula, o Keycloak
   * recusaria a criação da credencial (ou aceitaria e recusaria a troca depois), e o convite
   * falharia por um motivo que ninguém leria na tela.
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
    params: { organizationId: string; email: string; name: string },
  ): Promise<void> {
    await trx
      .insertInto("users")
      .values({
        organization_id: params.organizationId,
        email: params.email,
        name: params.name,
        role: "org_admin",
        status: "ativo",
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
   */
  async listUsers(tenantContext: TenantContext, options: { includeInactive?: boolean } = {}) {
    return withTenant(this.db, tenantContext, (trx) => {
      let query = trx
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
        ]);
      if (!options.includeInactive) {
        query = query.where("users.status", "in", ["ativo", "convite-pendente"]);
      }
      return query.orderBy("users.name").execute();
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
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .insertInto("teams")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          description: dto.description ?? null,
          manager_user_id: dto.managerUserId ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow(),
    );
  }

  /**
   * Cria de verdade um usuário no Keycloak (senha temporária — força troca no primeiro
   * login) e a linha em `users` com `status='convite-pendente'`. Sem SMTP no realm (achado
   * do fork de investigação desta fase): não há entrega de e-mail real, "convidar" É criar
   * a conta.
   */
  async inviteUser(tenantContext: TenantContext, dto: InviteUserDto) {
    // Fase 1 do doc 14: perfis passaram a ser da organização (migration 0036) — a busca por
    // slug agora é escopada por tenant, não mais um catálogo global.
    const profile = await this.permissionProfiles.findBySlug(
      tenantContext,
      dto.permissionProfileSlug,
    );
    if (!profile)
      throw new NotFoundException(`perfil de acesso '${dto.permissionProfileSlug}' não existe`);

    // Mesmo achado do bootstrap de organização (doc 10 §6): o perfil de usuário deste
    // realm exige `lastName` — sem ele, o primeiro login do convidado ficaria preso no
    // required action "Update Account Information" do Keycloak antes mesmo de chegar na
    // troca de senha temporária.
    const [firstName, ...rest] = dto.name.trim().split(/\s+/);
    const lastName = rest.length > 0 ? rest.join(" ") : firstName;

    // Achado ALTO da revisão de segurança desta fase: `ensureUser` REAPROVEITA a conta do
    // realm quando o e-mail já existe, e adicioná-la a uma segunda organização faz o token
    // passar a carregar dois `org_id` — o que derruba o login da pessoa no tenant original
    // (`extractOrganizationId` recusa token ambíguo). Convidar um e-mail que já pertence a
    // outra organização é recusado explicitamente, em vez de fundir os vínculos em silêncio.
    const existingOrganizations = await this.keycloakAdmin.countUserOrganizations(dto.email);
    if (existingOrganizations > 0) {
      throw new ConflictException(
        "este e-mail já pertence a outra organização desta instalação — use um endereço próprio desta organização",
      );
    }

    const temporaryPassword = this.senhaTemporaria(
      await this.passwordPolicy.lerPolitica(tenantContext),
    );
    const keycloakUserId = await this.keycloakAdmin.ensureUser({
      username: dto.email,
      email: dto.email,
      enabled: true,
      emailVerified: false,
      firstName,
      lastName,
      credentials: [{ type: "password", value: temporaryPassword, temporary: true }],
    });
    const orgInternalId = await this.keycloakAdmin.findOrganizationInternalIdByAlias(
      tenantContext.organizationId,
    );
    if (!orgInternalId)
      throw new NotFoundException(
        "organization não encontrada no Keycloak (alias sem organization correspondente)",
      );
    await this.keycloakAdmin.addOrganizationMember(orgInternalId, keycloakUserId);

    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .insertInto("users")
        .values({
          organization_id: tenantContext.organizationId,
          email: dto.email,
          name: dto.name,
          role: "member",
          status: "convite-pendente",
          team_id: dto.teamId ?? null,
          permission_profile_id: profile.id,
          // Fase 9 (D32): convidado nunca nasce e-mail mestre — só vira via setMasterEmail,
          // e só depois de já ser org_admin.
          is_master_email: false,
        })
        .returningAll()
        .executeTakeFirstOrThrow(),
    );

    // Senha temporária só existe neste retorno (uso único, nunca persistida em texto claro
    // em lugar nenhum) — quem convida é responsável por repassá-la ao convidado por um
    // canal fora deste sistema, já que não há SMTP real configurado nesta fase.
    return { ...row, temporaryPassword };
  }

  /**
   * Auto-atualização do PRÓPRIO perfil (`PATCH /users/me`, telefone/cargo — usados na
   * assinatura de e-mail). Diferente de `updateUserAssignment` (admin edita OUTRO
   * usuário): aqui resolve o alvo por e-mail do token (`ViewerEmail`), mesmo mecanismo já
   * usado por `communications.service.ts#resolveViewer` — nunca `tenantContext.userId`
   * (`sub` do Keycloak, espaço de UUID diferente de `users.id`).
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
      return trx
        .updateTable("users")
        .set({
          ...(dto.permissionProfileId !== undefined
            ? { permission_profile_id: dto.permissionProfileId }
            : {}),
          ...(dto.teamId !== undefined ? { team_id: dto.teamId } : {}),
        })
        .where("id", "=", userId)
        .returningAll()
        .executeTakeFirstOrThrow();
    });
  }

  // ---------------------------------------------------------------------------------------
  // Ciclo de vida de usuário (Fase 1 do doc 14 — bloqueador de produção nº 1)
  // ---------------------------------------------------------------------------------------

  /**
   * Desativa um usuário: revoga a sessão no Keycloak, desabilita a conta lá, marca `inativo`
   * aqui (o `JwtAuthGuard` recusa token já emitido a partir deste instante) e, se pedido,
   * reatribui a carteira inteira para outro usuário ativo.
   *
   * Keycloak ANTES do banco de propósito: se o banco falhar depois, o acesso já foi cortado
   * no provedor de identidade e o administrador só precisa repetir a operação. A ordem
   * inversa deixaria uma janela em que a linha diz "inativo" mas a sessão continua viva.
   */
  async deactivateUser(
    tenantContext: TenantContext,
    userId: string,
    dto: { reassignToUserId?: string; reason?: string },
  ) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") {
      throw new BadRequestException("usuário removido não pode ser desativado");
    }
    if (target.status === "inativo") {
      throw new BadRequestException("usuário já está desativado");
    }
    await this.assertNotSelf(tenantContext, target, "desativar");
    await this.precheckNotLastOrgAdmin(tenantContext, target);

    const keycloakUserId = await this.keycloakAdmin.findUserIdByUsername(target.email);
    // Escopado à organização: se a mesma conta de identidade também pertence a outro tenant,
    // ela é apenas desassociada daqui — desabilitar derrubaria o acesso da pessoa lá também
    // (achado ALTO da revisão de segurança desta fase).
    const identity = keycloakUserId
      ? await this.keycloakAdmin.detachUserFromOrganization(
          keycloakUserId,
          tenantContext.organizationId,
        )
      : null;

    return withTenant(this.db, tenantContext, async (trx) => {
      await this.assertNotLastOrgAdmin(trx, target);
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

      return {
        ...row,
        keycloakSessionRevoked: identity?.mode === "disabled",
        keycloakDetachedFromOrganization: identity?.mode === "detached",
        reassigned,
      };
    });
  }

  /** Desfaz a desativação: reabilita no Keycloak e volta o status. Não reverte reatribuição. */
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

    const row = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("users")
        .set({
          status: "ativo",
          deactivated_at: null,
          deactivated_by_user_id: null,
          deactivation_reason: null,
        })
        .where("id", "=", userId)
        .returning(["id", "name", "email", "status"])
        .executeTakeFirstOrThrow(),
    );

    const keycloakUserId = await this.keycloakAdmin.findUserIdByUsername(target.email);
    if (keycloakUserId) {
      await this.keycloakAdmin.enableUser(keycloakUserId);
    }
    return { ...row, keycloakEnabled: keycloakUserId !== null };
  }

  /**
   * Remoção terminal: apaga a conta no Keycloak, reatribui a carteira e substitui os dados
   * pessoais da linha por marcadores, mantendo `users.id` vivo — é FK de ~20 colunas de
   * histórico (`created_by_user_id`, `audit_log.actor_user_id`…), e um DELETE real
   * transformaria toda a trilha de "quem fez o quê" em `null`. O e-mail anonimizado carrega o
   * próprio id porque `users_org_email_key` continua valendo (migration 0037).
   */
  async removeUser(
    tenantContext: TenantContext,
    userId: string,
    dto: { reassignToUserId?: string },
  ) {
    const target = await this.loadTargetUser(tenantContext, userId);
    if (target.status === "removido") throw new BadRequestException("usuário já foi removido");
    await this.assertNotSelf(tenantContext, target, "remover");
    await this.precheckNotLastOrgAdmin(tenantContext, target);

    const keycloakUserId = await this.keycloakAdmin.findUserIdByUsername(target.email);
    // A conta só é APAGADA se pertencer exclusivamente a esta organização; caso contrário é
    // desassociada, preservando o acesso da pessoa nos outros tenants (achado ALTO da revisão
    // de segurança desta fase).
    const identity = keycloakUserId
      ? await this.keycloakAdmin.deleteUserIfExclusive(keycloakUserId, tenantContext.organizationId)
      : null;

    return withTenant(this.db, tenantContext, async (trx) => {
      await this.assertNotLastOrgAdmin(trx, target);
      const reassigned = dto.reassignToUserId
        ? await this.reassignPortfolio(trx, userId, dto.reassignToUserId)
        : null;

      // Equipes que a pessoa gerenciava ficam sem gestor (ou com o substituto) — deixar o id
      // de um usuário removido como gestor manteria um nome anonimizado no topo da equipe.
      await trx
        .updateTable("teams")
        .set({
          manager_user_id: dto.reassignToUserId ?? null,
          updated_at: new Date().toISOString(),
        })
        .where("manager_user_id", "=", userId)
        .execute();

      const row = await trx
        .updateTable("users")
        .set({
          status: "removido",
          name: "Usuário removido",
          email: `removido+${userId}@cmcrm.invalid`,
          phone: null,
          job_title: null,
          team_id: null,
          permission_profile_id: null,
          removed_at: new Date().toISOString(),
          removed_by_user_id: tenantContext.actorUserId ?? null,
          deactivated_at: new Date().toISOString(),
          deactivated_by_user_id: tenantContext.actorUserId ?? null,
        })
        .where("id", "=", userId)
        .returning(["id", "name", "email", "status", "removed_at as removedAt"])
        .executeTakeFirstOrThrow();

      return {
        ...row,
        keycloakAccountDeleted: identity?.deleted === true,
        keycloakDetachedFromOrganization: identity !== null && !identity.deleted,
        reassigned,
      };
    });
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
    const destination = await trx
      .selectFrom("users")
      .select(["id", "status"])
      .where("id", "=", toUserId)
      .executeTakeFirst();
    if (!destination) throw new BadRequestException("usuário de destino não encontrado");
    if (destination.status !== "ativo" && destination.status !== "convite-pendente") {
      throw new BadRequestException("usuário de destino precisa estar ativo");
    }
    if (fromUserId === toUserId) {
      throw new BadRequestException("origem e destino da reatribuição são o mesmo usuário");
    }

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
    const opportunities = await trx
      .updateTable("opportunities")
      .set({ owner_user_id: toUserId })
      .where("owner_user_id", "=", fromUserId)
      .executeTakeFirst();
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
   * Roda DENTRO da transação que desliga o usuário, com `for update` nas linhas de admin
   * (achado da revisão de segurança desta fase): a versão anterior checava numa transação
   * separada, então duas desativações concorrentes viam, cada uma, a outra como remanescente
   * e ambas passavam — deixando a organização sem administrador nenhum.
   */
  /**
   * Mesma regra, avaliada ANTES de tocar no Keycloak: sem isto, uma tentativa inválida já
   * teria desabilitado a conta no provedor de identidade antes de a transação recusar. Não
   * substitui a checagem transacional — é a que evita efeito colateral externo no caso comum.
   */
  private async precheckNotLastOrgAdmin(
    tenantContext: TenantContext,
    target: { id: string; role: string },
  ): Promise<void> {
    if (target.role !== "org_admin") return;
    const remaining = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("users")
        .select("id")
        .where("role", "=", "org_admin")
        .where("status", "in", ["ativo", "convite-pendente"])
        .where("id", "!=", target.id)
        .executeTakeFirst(),
    );
    if (!remaining) {
      throw new BadRequestException(
        "esta organização ficaria sem nenhum administrador ativo — promova outro usuário a administrador antes",
      );
    }
  }

  private async assertNotLastOrgAdmin(
    trx: Transaction<Database>,
    target: { id: string; role: string },
  ): Promise<void> {
    if (target.role !== "org_admin") return;
    const remaining = await trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .where("status", "in", ["ativo", "convite-pendente"])
      .where("id", "!=", target.id)
      .forUpdate()
      .executeTakeFirst();
    if (!remaining) {
      throw new BadRequestException(
        "esta organização ficaria sem nenhum administrador ativo — promova outro usuário a administrador antes",
      );
    }
  }

  // ---------------------------------------------------------------------------------------
  // E-mail mestre por tenant (Fase 9 do doc 14, D32) — quem é responsável por gerenciar a
  // instalação. Reaproveita o 'role'=org_admin já existente (CHECK na migration 0064): não
  // é um nível de permissão novo, é um marcador de responsabilidade sobre um admin que já
  // existe. NÃO tem relação com a regra de exclusividade de conta operacional por tenant
  // ('ensureUser'/'countUserOrganizations' em KeycloakAdminService) — essa regra continua
  // valendo para toda conta, inclusive o e-mail mestre; ver o relatório de fechamento da fase
  // para o raciocínio completo de por que essa exceção NÃO foi implementada.
  // ---------------------------------------------------------------------------------------

  /**
   * Designa o e-mail mestre da organização. Alvo precisa ser 'org_admin' ativo ou com
   * convite pendente (CHECK da migration 0064 já recusaria 'role' diferente; a validação
   * aqui devolve um erro legível em vez de estourar a constraint). Idempotente: chamar de
   * novo com quem já é mestre não muda nada. Atômico: desliga o mestre anterior e liga o
   * novo na mesma transação — o índice único parcial ('users_master_email_per_org') não
   * permite os dois 'true' ao mesmo tempo.
   */
  async setMasterEmail(tenantContext: TenantContext, userId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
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
      if (target.status !== "ativo" && target.status !== "convite-pendente") {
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

      if (dto.managerUserId) {
        // Mesma disciplina de `updateUserAssignment`: a FK do Postgres ignora RLS, então o
        // vínculo cross-tenant precisa ser recusado aqui explicitamente. E um gestor
        // desativado não pode assumir equipe.
        const manager = await trx
          .selectFrom("users")
          .select(["id", "status"])
          .where("id", "=", dto.managerUserId)
          .executeTakeFirst();
        if (!manager) throw new BadRequestException("gestor inválido");
        if (manager.status !== "ativo" && manager.status !== "convite-pendente") {
          throw new BadRequestException("gestor precisa ser um usuário ativo");
        }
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
   * consciente do admin e uma perda de vínculo que ninguém percebe.
   */
  async deleteTeam(tenantContext: TenantContext, teamId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("teams")
        .select(["id", "name"])
        .where("id", "=", teamId)
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("equipe não encontrada");

      const members = await trx
        .selectFrom("users")
        .select((eb) => eb.fn.countAll<string>().as("count"))
        .where("team_id", "=", teamId)
        .where("status", "!=", "removido")
        .executeTakeFirstOrThrow();
      if (Number(members.count) > 0) {
        throw new ConflictException(
          `equipe com ${members.count} usuário(s) vinculado(s) — mova essas pessoas para outra equipe (ou desative a equipe) antes de excluir`,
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
