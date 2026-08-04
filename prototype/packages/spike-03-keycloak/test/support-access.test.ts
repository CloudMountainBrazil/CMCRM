import { describe, expect, it } from "vitest";
import { getAdminToken } from "../src/keycloak-admin.js";
import { passwordGrant } from "../src/oidc-client.js";
import { baseUrl, realm, requireEnv } from "./setup.js";

/**
 * doc 06 §22, critério "support access": um usuário de suporte com privilégio mínimo
 * (roles do client `realm-management`: `impersonation` + `view-users`, não admin do
 * realm) consegue assumir a sessão de um usuário real para diagnóstico, e essa ação fica
 * registrada. Achado real deste spike: o Keycloak grava IMPERSONATE no endpoint de
 * eventos de USUÁRIO (`/admin/realms/{realm}/events`), não em `/admin-events` (que só
 * cobre operações CRUD via Admin REST) — quem for auditar acesso de suporte precisa olhar
 * o endpoint certo.
 */
describe("Acesso de suporte / impersonation (doc 06 §22, critério 'support access')", () => {
  it("usuário de suporte (não admin do realm) consegue impersonar o usuário de teste, e a ação fica auditável", async () => {
    const supportToken = await getAccessToken("support-agent", requireEnv("KEYCLOAK_SUPPORT_USER_PASSWORD"));

    const targetUserId = requireEnv("KEYCLOAK_TEST_USER_ID");
    const res = await fetch(`${baseUrl}/admin/realms/${realm}/users/${targetUserId}/impersonation`, {
      method: "POST",
      headers: { Authorization: `Bearer ${supportToken}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sameRealm: boolean };
    expect(body.sameRealm).toBe(true);

    const adminToken = await getAdminToken({
      baseUrl,
      adminUsername: requireEnv("KEYCLOAK_ADMIN_USER"),
      adminPassword: requireEnv("KEYCLOAK_ADMIN_PASSWORD"),
    });
    const eventsRes = await fetch(`${baseUrl}/admin/realms/${realm}/events?type=IMPERSONATE&max=5`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const events = (await eventsRes.json()) as Array<{ type: string; userId: string }>;
    expect(events.some((e) => e.type === "IMPERSONATE" && e.userId === targetUserId)).toBe(true);
  });

  it("usuário de suporte não tem role de admin do realm (privilégio mínimo, não é uma conta mestre)", async () => {
    const supportToken = await getAccessToken("support-agent", requireEnv("KEYCLOAK_SUPPORT_USER_PASSWORD"));
    const payload = JSON.parse(Buffer.from(supportToken.split(".")[1]!, "base64url").toString("utf8")) as {
      resource_access?: Record<string, { roles: string[] }>;
    };
    const realmManagementRoles = payload.resource_access?.["realm-management"]?.roles ?? [];
    expect(realmManagementRoles).toContain("impersonation");
    expect(realmManagementRoles).not.toContain("realm-admin");
    expect(realmManagementRoles).not.toContain("manage-users");
  });
});

async function getAccessToken(username: string, password: string): Promise<string> {
  const { body } = await passwordGrant(
    { baseUrl, realm, clientId: "cmcrm-app", clientSecret: requireEnv("KEYCLOAK_APP_CLIENT_SECRET") },
    username,
    password,
    undefined,
    "openid",
  );
  return (body as { access_token: string }).access_token;
}
