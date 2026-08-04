import "dotenv/config";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Provisionamento idempotente do realm de teste deste spike. Reproduz em código a
 * investigação feita manualmente contra a Admin REST API (ver ADR 0003) — decisão de
 * topologia: 1 realm por ambiente (aqui, o ambiente de teste do spike), tenants CMCRM
 * modelados como Keycloak Organizations dentro do mesmo realm (modelo SaaS, doc 06 §10.1).
 * O alias de cada Organization é literalmente o `organizations.id` (UUID) do Spike 2 — é
 * essa igualdade deliberada que vira o claim `org_id` no token (ver src/jwt-verify.ts).
 */
async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
  const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  await admin.ensureRealm(realm, {
    organizationsEnabled: true,
    sslRequired: "none",
    accessTokenLifespan: 45,
    displayName: "CMCRM Spike 03 (Keycloak)",
    // Só para este realm de teste: aumenta a tolerância de passos futuros do TOTP (padrão
    // do Keycloak é 1) para a suíte de testes poder emitir vários logins com MFA em
    // sequência rápida sem colidir com `otpPolicyCodeReusable=false` — em produção este
    // valor volta ao padrão (a folga maior é uma trade-off de conveniência de teste, não
    // uma recomendação de segurança). Ver test/setup.ts (`testUserTotp`) e ADR §MFA.
    otpPolicyLookAheadWindow: 500,
  });
  console.log(`realm ${realm} ok`);

  // Admin events (não é o padrão do Keycloak) — sem isso, ações administrativas como
  // impersonation não deixam trilha nenhuma, o que violaria o próprio critério "acesso de
  // suporte" (precisa ser auditável, não só possível). Ver test/support-access.test.ts.
  await admin.request("PUT", `/admin/realms/${realm}/events/config`, {
    adminEventsEnabled: true,
    adminEventsDetailsEnabled: true,
    eventsEnabled: true,
  });
  console.log("admin events habilitados");

  const clientInternalId = await admin.ensureClient(realm, {
    clientId: "cmcrm-app",
    protocol: "openid-connect",
    publicClient: false,
    standardFlowEnabled: true,
    directAccessGrantsEnabled: true,
    serviceAccountsEnabled: true,
    redirectUris: ["http://localhost:5173/*"],
    webOrigins: ["http://localhost:5173"],
    // client-level override do lifespan do access token: mais curto que o padrão do realm
    // (45s) para o teste de expiração não precisar esperar quase um minuto (achado
    // operacional deste spike — ver test/token-lifecycle.test.ts).
    attributes: { "access.token.lifespan": "6" },
  });
  await admin.getClientSecret(realm, clientInternalId); // só confirma que o secret é obtível; valor não é impresso aqui
  console.log("client cmcrm-app ok (secret gravado em .env pelo operador, não impresso aqui)");

  const orgScope = await admin.request<Array<{ id: string; name: string }>>("GET", `/admin/realms/${realm}/client-scopes`);
  const organizationScope = orgScope.json?.find((s) => s.name === "organization");
  if (!organizationScope) throw new Error("client-scope 'organization' não encontrado — feature organization está habilitada?");

  await admin.request("PUT", `/admin/realms/${realm}/clients/${clientInternalId}/default-client-scopes/${organizationScope.id}`);

  const mappers = await admin.request<Array<{ name: string }>>(
    "GET",
    `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`,
  );
  if (!mappers.json?.some((m) => m.name === "cmcrm-org-id")) {
    await admin.request("POST", `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`, {
      name: "cmcrm-org-id",
      protocol: "openid-connect",
      protocolMapper: "oidc-organization-membership-mapper",
      config: {
        "id.token.claim": "true",
        "access.token.claim": "true",
        "introspection.token.claim": "true",
        "claim.name": "org_id",
        "jsonType.label": "String",
        multivalued: "true",
      },
    });
  }
  console.log("client-scope 'organization' + mapper org_id ok");

  const tenants = [
    { name: "Acme Consultoria", alias: "882e72f5-7528-4c97-bc8d-e0d032d738cd", domain: "acme.test" },
    { name: "Cafe Bom Dia Alimentos", alias: "c4d83aa1-8ace-427b-914c-0690837c7f42", domain: "cafebomdia.test" },
  ];
  const orgIds: Record<string, string> = {};
  for (const tenant of tenants) {
    orgIds[tenant.alias] = await admin.ensureOrganization(realm, {
      name: tenant.name,
      alias: tenant.alias,
      domains: [{ name: tenant.domain, verified: true }],
    });
    console.log(`organization alias=${tenant.alias} (${tenant.name}) ok`);
  }

  const testUserPassword = requireEnv("KEYCLOAK_TEST_USER_PASSWORD");
  const userId = await admin.ensureUser(realm, {
    username: "admin@acme.test",
    email: "admin@acme.test",
    enabled: true,
    emailVerified: true,
    firstName: "Admin",
    lastName: "Acme",
    credentials: [{ type: "password", value: testUserPassword, temporary: false }],
  });
  const acmeOrgId = orgIds["882e72f5-7528-4c97-bc8d-e0d032d738cd"]!;
  if (!(await admin.isOrganizationMember(realm, acmeOrgId, userId))) {
    await admin.addOrganizationMember(realm, acmeOrgId, userId);
  }
  console.log("usuário admin@acme.test ok, membro da organization acme");

  // SAML SP de teste — critério "SAML" do doc 06 §22. Não há um SP consumidor real ainda
  // no roadmap do CMCRM (ver ADR); a prova aqui é o IdP do Keycloak servindo um descriptor
  // SAML 2.0 real e assinado, não uma integração ponta a ponta com um SP específico.
  await admin.ensureClient(realm, {
    clientId: "cmcrm-saml-sp",
    protocol: "saml",
    enabled: true,
    redirectUris: ["http://localhost:5174/saml/acs"],
    attributes: { "saml.authnstatement": "true", saml_name_id_format: "email" },
  });
  console.log("client SAML cmcrm-saml-sp ok");

  // role de suporte (impersonation) — ver ADR §"acesso de suporte" e test/support-access.test.ts
  const supportPassword = requireEnv("KEYCLOAK_SUPPORT_USER_PASSWORD");
  const supportUserId = await admin.ensureUser(realm, {
    username: "support-agent",
    email: "support-agent@cloudmountain.test",
    enabled: true,
    emailVerified: true,
    firstName: "Support",
    lastName: "Agent",
    credentials: [{ type: "password", value: supportPassword, temporary: false }],
  });
  const realmManagement = await admin.findClientId(realm, "realm-management");
  if (realmManagement) {
    const { json: availableRoles } = await admin.request<Array<{ id: string; name: string }>>(
      "GET",
      `/admin/realms/${realm}/users/${supportUserId}/role-mappings/clients/${realmManagement}/available`,
    );
    const wanted = ["impersonation", "view-users"];
    const toAssign = availableRoles?.filter((r) => wanted.includes(r.name)) ?? [];
    if (toAssign.length > 0) {
      await admin.request("POST", `/admin/realms/${realm}/users/${supportUserId}/role-mappings/clients/${realmManagement}`, toAssign);
    }
  }
  console.log("usuário support-agent ok, com roles de impersonation");

  console.log("\nbootstrap concluído. client secret e senhas ficam só no .env local (nunca impressos).");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
