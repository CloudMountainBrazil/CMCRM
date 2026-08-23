import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AdminClient, getServiceAccountToken } from "infra-keycloak";
import { requireEnv } from "../../../config/require-env.js";

/**
 * Fase 1 (doc 10 §3): primeira vez que a API real (não um script standalone) precisa criar
 * organization/usuário de verdade no Keycloak — bootstrap de tenant (`OrganizationsService`)
 * e convite de usuário (`UsersTeamsService`). Reaproveita `AdminClient` tal qual (doc 10 §2
 * item 5), sem reinventar; só embrulha a obtenção do token por chamada (operações pouco
 * frequentes — criar organização, convidar usuário — não um hot-path que justifique
 * cache/renovação de token).
 */
@Injectable()
export class KeycloakAdminService {
  private readonly baseUrl: string;
  private readonly realm: string;

  constructor(@Inject(ConfigService) private readonly config: ConfigService) {
    this.baseUrl = requireEnv(this.config, "KEYCLOAK_BASE_URL");
    this.realm = requireEnv(this.config, "KEYCLOAK_REALM");
  }

  /**
   * Fase 14 (doc 14 §8, item 58): deixou de autenticar como o superadmin do realm `master`
   * (controle do servidor Keycloak inteiro) via `password` grant. Usa `client_credentials`
   * contra `cmcrm-api-service`, client confidencial escopado só ao realm `cmcrm`.
   */
  private async client(): Promise<AdminClient> {
    const token = await getServiceAccountToken({
      baseUrl: this.baseUrl,
      realm: this.realm,
      clientId: requireEnv(this.config, "KEYCLOAK_SERVICE_CLIENT_ID"),
      clientSecret: requireEnv(this.config, "KEYCLOAK_SERVICE_CLIENT_SECRET"),
    });
    return new AdminClient(this.baseUrl, token);
  }

  async ensureOrganization(rep: {
    name: string;
    alias: string;
    domains: Array<{ name: string; verified: boolean }>;
  }): Promise<string> {
    const admin = await this.client();
    return admin.ensureOrganization(this.realm, rep);
  }

  async ensureUser(rep: Record<string, unknown> & { username: string }): Promise<string> {
    const admin = await this.client();
    return admin.ensureUser(this.realm, rep);
  }

  /**
   * `alias` é o `organizations.id` de negócio (Postgres) — o id INTERNO da Organization no
   * Keycloak é outro UUID, gerado pelo próprio Keycloak (ADR 0004 §3.1.1, já documentado em
   * `bootstrap-realm.ts`). Achado real desta fase: esquecer essa tradução em
   * `UsersTeamsService.inviteUser` (que só tem o alias via `tenantContext.organizationId`,
   * nunca o id interno) quebrava `addOrganizationMember` com um erro obscuro
   * (`json?.some is not a function`, porque `GET .../organizations/{alias}/members` com um
   * id que não é o interno não devolve a lista esperada).
   */
  async findOrganizationInternalIdByAlias(alias: string): Promise<string | null> {
    const admin = await this.client();
    const found = await admin.findOrganizationByAlias(this.realm, alias);
    return found?.id ?? null;
  }

  async addOrganizationMember(orgInternalId: string, userId: string): Promise<void> {
    const admin = await this.client();
    if (!(await admin.isOrganizationMember(this.realm, orgInternalId, userId))) {
      await admin.addOrganizationMember(this.realm, orgInternalId, userId);
    }
  }

  async findUserIdByUsername(username: string): Promise<string | null> {
    const admin = await this.client();
    return admin.findUserId(this.realm, username);
  }

  /**
   * Desligamento no provedor de identidade, escopado à organização que pediu.
   *
   * Achado ALTO da revisão de segurança da Fase 1 (doc 14): a conta do Keycloak é **global do
   * realm**, enquanto `users` é por organização — o mesmo e-mail existe legitimamente em dois
   * tenants (a unicidade em `users` é por `organization_id + email`). Desabilitar/derrubar a
   * conta a partir de UM tenant tirava o acesso da pessoa em TODOS os outros; a versão
   * anterior deste método fazia exatamente isso. Agora:
   *
   * - conta pertence só a esta organização → desabilita e derruba a sessão (o desligamento é
   *   real e imediato);
   * - conta pertence a mais de uma → **apenas remove a associação com esta organização**. A
   *   pessoa continua entrando nos outros tenants, e perde este porque `users.status` vira
   *   `inativo` e o `JwtAuthGuard` recusa o token.
   *
   * Devolve o que de fato aconteceu, para o serviço registrar a verdade em vez de presumir.
   */
  async detachUserFromOrganization(
    userId: string,
    organizationAlias: string,
  ): Promise<{ mode: "disabled" | "detached"; organizationCount: number }> {
    const admin = await this.client();
    const organizations = await admin.listUserOrganizations(this.realm, userId);

    if (organizations.length > 1) {
      const target = organizations.find((org) => org.alias === organizationAlias);
      if (target) await admin.removeOrganizationMember(this.realm, target.id, userId);
      return { mode: "detached", organizationCount: organizations.length };
    }

    // Ordem importa: desabilitar primeiro e derrubar depois fecha a janela em que o usuário
    // renovaria o token entre as duas operações.
    await admin.setUserEnabled(this.realm, userId, false);
    await admin.logoutUser(this.realm, userId);
    return { mode: "disabled", organizationCount: organizations.length };
  }

  async enableUser(userId: string): Promise<void> {
    const admin = await this.client();
    await admin.setUserEnabled(this.realm, userId, true);
  }

  /**
   * Só apaga a conta quando ela pertence exclusivamente a esta organização — mesmo raciocínio
   * de `detachUserFromOrganization`, com uma diferença importante: apagar é irreversível, e
   * apagar a conta de alguém que trabalha em outro tenant destruiria o acesso dele lá para
   * sempre.
   */
  async deleteUserIfExclusive(
    userId: string,
    organizationAlias: string,
  ): Promise<{ deleted: boolean; organizationCount: number }> {
    const admin = await this.client();
    const organizations = await admin.listUserOrganizations(this.realm, userId);

    if (organizations.length > 1) {
      const target = organizations.find((org) => org.alias === organizationAlias);
      if (target) await admin.removeOrganizationMember(this.realm, target.id, userId);
      return { deleted: false, organizationCount: organizations.length };
    }

    await admin.setUserEnabled(this.realm, userId, false);
    await admin.logoutUser(this.realm, userId);
    await admin.deleteUser(this.realm, userId);
    return { deleted: true, organizationCount: organizations.length };
  }

  /** Quantas organizações do realm a conta deste e-mail já integra (0 se a conta não existe). */
  async countUserOrganizations(username: string): Promise<number> {
    const admin = await this.client();
    const userId = await admin.findUserId(this.realm, username);
    if (!userId) return 0;
    return (await admin.listUserOrganizations(this.realm, userId)).length;
  }
}
