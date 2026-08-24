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
  const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((o) => o.trim());
  /**
   * Doc 19, Fase 2 — para onde a tela de erro do Keycloak manda quem clicar em "Voltar para o
   * CMCRM" (`rootUrl`/`baseUrl` do client, logo abaixo). `WEB_ORIGIN` é uma LISTA e a ordem
   * dela é acidental: neste ambiente `http://localhost:5173` vem primeiro, e mandar para
   * `localhost` quem acessa o produto pelo endereço da rede leva a uma página que não abre.
   *
   * Entre os endereços cadastrados, o HTTPS é o que uma pessoa realmente usa: o login depende
   * de PKCE, que depende de Web Crypto, que só existe em contexto seguro — `localhost` é a
   * exceção que o navegador abre para quem desenvolve na própria máquina, não o caminho de
   * quem usa o sistema. Sem nenhum HTTPS na lista, o primeiro serve.
   */
  const enderecoDeVolta = webOrigins.find((o) => o.startsWith("https://")) ?? webOrigins[0];

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  /**
   * Fase 13 do doc 14 (D37) aplicou o hardening do realm **ao vivo, pela Admin REST API**, e
   * nada dele entrou aqui. O resultado é pior que "config não versionada": este script trazia
   * `sslRequired: "none"` escrito, então cada execução do bootstrap **desfazia** o
   * `sslRequired: external` que a fase tinha aplicado. Medido em 22/08/2026 — o realm estava em
   * `none`, com o resto do hardening intacto.
   *
   * O resto sobreviveu por acaso: `ensureRealm` faz `PUT` com merge (`{...existing, ...extra}`),
   * então preserva tudo que NÃO está neste objeto. `sslRequired` morreu justamente por estar.
   *
   * Os valores abaixo foram lidos do realm real depois do hardening, não escolhidos agora.
   * Recriar o realm do zero passa a produzir a mesma instalação endurecida, em vez de uma
   * instalação nua que alguém precisa lembrar de endurecer de novo.
   */
  await admin.ensureRealm(realm, {
    organizationsEnabled: true,
    /**
     * `external` exige TLS de fora da rede privada e libera o caminho interno — que é o que a
     * API usa (`KEYCLOAK_BASE_URL=http://127.0.0.1:8280`, HTTP puro). Isso foi **provado antes
     * de versionar**, não presumido: com `external` aplicado, o service account obteve token
     * pelo caminho interno (200) e escreveu no realm (POST/DELETE de usuário, 201/204), e o
     * login real pelo navegador via HTTPS continuou passando.
     *
     * A variável existe para o caso de uma instalação servir o Keycloak por HTTP puro de fora
     * da máquina — aí `none` é a única opção que funciona, e a decisão fica explícita em vez de
     * embutida no código.
     */
    sslRequired: process.env.KEYCLOAK_SSL_REQUIRED ?? "external",
    /**
     * Achado 53 da auditoria da Fase 12: o realm nascia sem política de senha nenhuma.
     */
    passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(5)",
    /**
     * Achado 55: os parâmetros de força bruta já existiam com valores sensatos — só o
     * interruptor estava desligado. Ligá-lo sem versionar significava religar a cada recriação.
     */
    bruteForceProtected: true,
    permanentLockout: false,
    failureFactor: 30,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: 900,
    minimumQuickLoginWaitSeconds: 60,
    quickLoginCheckMilliSeconds: 1000,
    /**
     * Achado 56: um refresh token roubado valia até o fim da sessão. Com revogação ligada e
     * reuso zero, cada refresh invalida o anterior — reapresentar um token já usado falha.
     */
    revokeRefreshToken: true,
    refreshTokenMaxReuse: 0,
    /**
     * Auto-cadastro e auto-reset de senha ficam desligados: quem entra no CMCRM é convidado por
     * um administrador do tenant, e o fluxo de senha passa pelo produto.
     */
    registrationAllowed: false,
    resetPasswordAllowed: false,
    accessTokenLifespan: 300,
    /**
     * Doc 19, Fase 2 — o `displayName` NÃO é um rótulo interno de administração: o
     * `template.ftl` do tema de login o injeta no `<title>` da aba (`loginTitle`) e no
     * cabeçalho da página (`loginTitleHtml`). O valor anterior levava o ambiente junto e
     * chegava assim a quem usa o sistema: "Entrar em CMCRM (produção — cmcrm-dev-01)". Quem
     * precisa saber em que host está é quem administra, e para isso existe o console de
     * administração — não a tela de entrada de quem só quer trabalhar.
     */
    displayName: "CMCRM",
    /**
     * O tema `cmcrm` existe desde a Fase 11.4 Parte B do doc 12, mas era aplicado à mão pelo
     * console: `loginTheme` nunca esteve neste script. Recriar o realm — que é justamente o
     * que este bootstrap idempotente serve para fazer — devolvia a instalação ao tema padrão
     * do Keycloak, e ninguém saberia até ver a tela.
     */
    loginTheme: "cmcrm",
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
    /**
     * Doc 19, Fase 2 — sem `baseUrl` a tela de ERRO do Keycloak fica sem saída. O template
     * só oferece o "Voltar para o CMCRM" dentro de um `<#if client.baseUrl?has_content>`, e o
     * campo estava vazio: quem caísse num erro de login (endereço adulterado, cookie perdido,
     * client errado) via a explicação e nenhum caminho de volta a não ser digitar o endereço
     * de novo.
     */
    rootUrl: enderecoDeVolta,
    baseUrl: enderecoDeVolta,
    attributes: { "pkce.code.challenge.method": "S256" },
  });
  console.log("client público cmcrm-web (PKCE) ok");

  const orgScope = await admin.request<Array<{ id: string; name: string }>>(
    "GET",
    `/admin/realms/${realm}/client-scopes`,
  );
  const organizationScope = orgScope.json?.find((s) => s.name === "organization");
  if (!organizationScope)
    throw new Error(
      "client-scope 'organization' não encontrado — feature organization está habilitada?",
    );

  // Achado real da Fase 0: neste Keycloak 26.4, este PUT devolve 204 mas NÃO move
  // "organization" de optional para default de forma confiável (verificado via
  // GET .../default-client-scopes depois — o scope continua em optional-client-scopes).
  // Mantido como best-effort (não quebra nada se um dia passar a funcionar), mas a garantia
  // real de que o token carrega org_id vem de apps/web/src/auth/oidc.ts pedindo
  // `scope=organization` explicitamente na authorization request — não deste PUT.
  await admin.request(
    "PUT",
    `/admin/realms/${realm}/clients/${clientInternalId}/default-client-scopes/${organizationScope.id}`,
  );

  const mappers = await admin.request<Array<{ name: string }>>(
    "GET",
    `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`,
  );
  if (!mappers.json?.some((m) => m.name === "cmcrm-org-id")) {
    await admin.request(
      "POST",
      `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`,
      {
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
      },
    );
  }
  // Mapper de audience: por padrão o access token de um client público só tem "account"
  // em `aud` — sem isso, apps/api/src/modules/identity (verificação JWKS + audience)
  // rejeitaria todo token real emitido para cmcrm-web.
  if (!mappers.json?.some((m) => m.name === "cmcrm-web-audience")) {
    await admin.request(
      "POST",
      `/admin/realms/${realm}/clients/${clientInternalId}/protocol-mappers/models`,
      {
        name: "cmcrm-web-audience",
        protocol: "openid-connect",
        protocolMapper: "oidc-audience-mapper",
        config: {
          "included.client.audience": "cmcrm-web",
          "id.token.claim": "false",
          "access.token.claim": "true",
        },
      },
    );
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
  /**
   * Fase 5 do doc 14 (D6, ADR 0013 §2.8) — o papel que separa LER o Sistema de Atualização de
   * AGIR nele. Fica aqui, versionado, e não só aplicado ao vivo pela Admin API: foi exatamente
   * assim que o hardening do realm da Fase 13 se perdeu — recriar o realm o desfazia. Criar o
   * papel não concede a ninguém; conceder é ato de operação, em `scripts/papel-de-operador.ts`.
   */
  await admin.ensureRealmRole(
    realm,
    "cmcrm-platform-operator",
    // Limite real de 255 caracteres (ver `ensureRealmRole`) — o porquê completo desta separação
    // de permissão está no ADR 0013 §2.8, não cabe e não pertence a um campo de descrição.
    "Aciona o Sistema de Atualização do CMCRM (atualizar agora, planejar, cancelar). Ler é de org_admin; agir exige este papel de realm, que não pertence a organização nenhuma. Ver ADR 0013 §2.8.",
  );
  console.log(
    'papel de realm "cmcrm-platform-operator" ok (conceder: pnpm --filter infra-keycloak papel-de-operador -- --conceder <usuario>)',
  );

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
    console.log(
      "DEV_ORG_ID ausente — pulando seed de organization/usuário de desenvolvimento (esperado numa instalação real).",
    );
  }

  console.log(
    "\nbootstrap concluído. senha do usuário (se houver) fica só no .env local (nunca impressa).",
  );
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
