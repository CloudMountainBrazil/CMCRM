import "dotenv/config";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Provisionamento idempotente do realm REAL de produção (`cmcrm`) — reaproveita o script
 * de bootstrap do Gate E, Spike 3 (ADR 0004 §3.1/§3.7), adaptado de "2 tenants de teste
 * efêmeros" para "1 tenant real de desenvolvimento" (DEV_ORG_ID, o mesmo id usado por
 * packages/db/scripts/seed-dev-tenant.ts). Diferença estrutural do client em relação ao
 * spike: aqui é um client PÚBLICO com PKCE (SPA real em apps/web), não confidencial com
 * Direct Access Grant — não há segredo de client para guardar num navegador.
 */
async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = requireEnv("KEYCLOAK_REALM");
  const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
  const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");
  // WEB_ORIGIN aceita lista separada por vírgula (mesmo padrão de apps/api/src/main.ts) —
  // achado real: recriar o realm (ex. limpeza de dados de teste) resetava o client
  // cmcrm-web para só `http://localhost:5173`, derrubando o acesso via IP da rede local
  // que só existia como ajuste manual via admin API, perdido a cada recriação.
  const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:5173").split(",").map((o) => o.trim());

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  await admin.ensureRealm(realm, {
    organizationsEnabled: true,
    sslRequired: "none",
    accessTokenLifespan: 300,
    displayName: "CMCRM (produção — cmcrm-dev-01)",
  });
  console.log(`realm ${realm} ok`);

  await admin.request("PUT", `/admin/realms/${realm}/events/config`, {
    adminEventsEnabled: true,
    adminEventsDetailsEnabled: true,
    eventsEnabled: true,
  });
  console.log("events habilitados");

  const clientInternalId = await admin.ensureClient(realm, {
    clientId: "cmcrm-web",
    protocol: "openid-connect",
    publicClient: true,
    standardFlowEnabled: true,
    directAccessGrantsEnabled: false,
    // Fase 14 (doc 10 §3): achado real ao validar a instalação dedicada do zero — este
    // script estava hardcoded para o front de dev (`localhost:5173`, porta do Vite dev
    // server); a instalação dedicada serve `apps/web` buildado noutra porta (`4273`, ver
    // `infra/dedicated/docker-compose.yml`) e login falhava com "Invalid redirect_uri".
    // `WEB_ORIGIN` já existe e serve exatamente para isso do lado da API (`main.ts`, CORS)
    // — mesma variável, mesmo valor, sem introduzir uma segunda fonte de verdade.
    redirectUris: webOrigins.map((o) => `${o}/*`),
    webOrigins,
    attributes: { "pkce.code.challenge.method": "S256" },
  });
  console.log("client público cmcrm-web (PKCE) ok");

  const orgScope = await admin.request<Array<{ id: string; name: string }>>("GET", `/admin/realms/${realm}/client-scopes`);
  const organizationScope = orgScope.json?.find((s) => s.name === "organization");
  if (!organizationScope) throw new Error("client-scope 'organization' não encontrado — feature organization está habilitada?");

  // Achado real da Fase 0: neste Keycloak 26.4, este PUT devolve 204 mas NÃO move
  // "organization" de optional para default de forma confiável (verificado via
  // GET .../default-client-scopes depois — o scope continua em optional-client-scopes).
  // Mantido como best-effort (não quebra nada se um dia passar a funcionar), mas a garantia
  // real de que o token carrega org_id vem de apps/web/src/auth/oidc.ts pedindo
  // `scope=organization` explicitamente na authorization request — não deste PUT.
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
  // Mapper de audience: por padrão o access token de um client público só tem "account"
  // em `aud` — sem isso, apps/api/src/modules/identity (verificação JWKS + audience)
  // rejeitaria todo token real emitido para cmcrm-web.
  if (!mappers.json?.some((m) => m.name === "cmcrm-web-audience")) {
    await admin.request("POST", `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`, {
      name: "cmcrm-web-audience",
      protocol: "openid-connect",
      protocolMapper: "oidc-audience-mapper",
      config: {
        "included.client.audience": "cmcrm-web",
        "id.token.claim": "false",
        "access.token.claim": "true",
      },
    });
  }
  console.log("client-scope 'organization' + mappers org_id/audience ok");

  // Fase 14 (doc 10 §3): DEV_ORG_ID/DEV_ORG_NAME/DEV_ORG_DOMAIN/DEV_USER_* criam uma
  // organization+usuário FALSOS direto no Keycloak, por fora do fluxo real do produto
  // (`POST /organizations/bootstrap`, que grava Postgres+Keycloak juntos) — conveniência
  // só para o ambiente de desenvolvimento (cmcrm-dev-01). Numa instalação real (dedicada
  // ou SaaS) isso criaria uma organization "órfã" no Keycloak sem linha correspondente em
  // `organizations` no Postgres, e ainda colidiria com o bootstrap single-shot real
  // (achado crítico de segurança desta fase, `organizations.service.ts`). Passo opcional,
  // pulado quando `DEV_ORG_ID` não está setado — o runbook de instalação real (doc 11 §2)
  // nunca define essas variáveis.
  if (process.env.DEV_ORG_ID) {
    const orgId = requireEnv("DEV_ORG_ID");
    const orgName = requireEnv("DEV_ORG_NAME");
    const orgDomain = requireEnv("DEV_ORG_DOMAIN");
    // `alias` é o organizations.id de negócio (UUID) — id INTERNO da Organization no
    // Keycloak é outro UUID, diferente, gerado pelo próprio Keycloak (ADR 0004 §3.1.1). A
    // API de membros exige o id interno, nunca o alias.
    const orgInternalId = await admin.ensureOrganization(realm, {
      name: orgName,
      alias: orgId,
      domains: [{ name: orgDomain, verified: true }],
    });
    console.log(`organization alias=${orgId} (${orgName}) ok`);

    const userEmail = requireEnv("DEV_USER_EMAIL");
    const userPassword = requireEnv("DEV_USER_PASSWORD");
    const userId = await admin.ensureUser(realm, {
      username: userEmail,
      email: userEmail,
      enabled: true,
      emailVerified: true,
      firstName: "Admin",
      lastName: "CMCRM Dev",
      credentials: [{ type: "password", value: userPassword, temporary: false }],
    });
    if (!(await admin.isOrganizationMember(realm, orgInternalId, userId))) {
      await admin.addOrganizationMember(realm, orgInternalId, userId);
    }
    console.log(`usuário ${userEmail} ok, membro da organization ${orgId}`);
  } else {
    console.log("DEV_ORG_ID ausente — pulando seed de organization/usuário de desenvolvimento (esperado numa instalação real).");
  }

  console.log("\nbootstrap concluído. senha do usuário (se houver) fica só no .env local (nunca impressa).");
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
