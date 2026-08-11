import { Injectable } from "@nestjs/common";
import { AdminClient, getAdminToken } from "infra-keycloak";

/**
 * Fase 1 (doc 10 §3): primeira vez que a API real (não um script standalone) precisa criar
 * organization/usuário de verdade no Keycloak — bootstrap de tenant (`OrganizationsService`)
 * e convite de usuário (`UsersTeamsService`). Reaproveita `AdminClient`/`getAdminToken` tal
 * qual (doc 10 §2 item 5), sem reinventar; só embrulha a obtenção de token admin por
 * chamada (operações pouco frequentes — criar organização, convidar usuário — não um
 * hot-path que justifique cache/renovação de token).
 */
@Injectable()
export class KeycloakAdminService {
  private readonly baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  private readonly realm = requireEnv("KEYCLOAK_REALM");

  private async client(): Promise<AdminClient> {
    const token = await getAdminToken({
      baseUrl: this.baseUrl,
      adminUsername: requireEnv("KEYCLOAK_ADMIN_USER"),
      adminPassword: requireEnv("KEYCLOAK_ADMIN_PASSWORD"),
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
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}
