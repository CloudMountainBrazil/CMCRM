import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
// doc 10 §6 item 1 (achado da Fase 0): @Inject() explícito em todo construtor Nest.
import { randomUUID } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { KeycloakAdminService } from "../identity/infrastructure/keycloak-admin.service.js";
import { PermissionProfilesService } from "../permissions/permission-profiles.service.js";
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
  ) {}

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

  async listUsers(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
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
          "permission_profiles.id as permissionProfileId",
          "permission_profiles.slug as permissionProfileSlug",
          "permission_profiles.name as permissionProfileName",
        ])
        .orderBy("users.name")
        .execute(),
    );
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
        ])
        .orderBy("teams.name")
        .execute();

      const counts = await trx
        .selectFrom("users")
        .select(["team_id", (eb) => eb.fn.countAll().as("count")])
        .where("team_id", "is not", null)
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
    const profile = await this.permissionProfiles.findBySlug(dto.permissionProfileSlug);
    if (!profile)
      throw new NotFoundException(`perfil de acesso '${dto.permissionProfileSlug}' não existe`);

    // Mesmo achado do bootstrap de organização (doc 10 §6): o perfil de usuário deste
    // realm exige `lastName` — sem ele, o primeiro login do convidado ficaria preso no
    // required action "Update Account Information" do Keycloak antes mesmo de chegar na
    // troca de senha temporária.
    const [firstName, ...rest] = dto.name.trim().split(/\s+/);
    const lastName = rest.length > 0 ? rest.join(" ") : firstName;

    const temporaryPassword = randomUUID();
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
      // Achado real da revisão de segurança independente da Fase 14: diferente de
      // `permissionProfileId` (FK para o catálogo GLOBAL `permission_profiles`, sem
      // organização própria para validar), `teamId` referencia `teams`, uma tabela COM
      // `organization_id` — sem esta checagem, a FK do Postgres (que ignora RLS) aceitava
      // silenciosamente o `team_id` de outra organização, mesmo padrão de
      // `assertCompanyInOrg`/`assertUserInOrg` já usado em `opportunities.service.ts`.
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
}
