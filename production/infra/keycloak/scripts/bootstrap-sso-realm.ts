import "dotenv/config";
import { AdminClient, getAdminToken } from "../src/keycloak-admin.js";

/**
 * Fase 13 do catálogo "Reforma CloudMountain" — provisiona o realm COMPARTILHADO pelos três
 * produtos (CMCRM, PreSales e CMSaaS), que é o que torna possível entrar uma vez e circular
 * entre eles sem novo login.
 *
 * Por que um realm só, e não um por produto: a sessão de navegador do Keycloak é POR REALM.
 * Com três realms federados entre si, sair do CMCRM e abrir o CMSaaS mostraria uma tela pedindo
 * para escolher o provedor e clicar — isso é federação, não SSO. Para atravessar os três sem
 * novo login, os três precisam ser clients do MESMO realm. Decisão do dono, 30/08/2026.
 *
 * Por que um realm NOVO em vez de reaproveitar `cmcrm`: o realm `cmcrm` acumulou 710 usuários e
 * 585 organizations de teste ponta a ponta (domínios `.test`), medidos em 30/08/2026 — contra
 * UM usuário e UMA organization reais. Além disso o nome do realm aparece na URL da tela de
 * login (`/realms/<realm>/`), e mandar quem usa o PreSales se autenticar em `/realms/cmcrm/`
 * seria expor um detalhe interno errado. Decisão do dono, 30/08/2026.
 *
 * Este script NÃO substitui `bootstrap-realm.ts`: aquele continua provisionando o realm `cmcrm`
 * e é o caminho de volta se esta migração precisar ser desfeita. Os dois convivem até a fase
 * seguinte concluir a migração do PreSales e do CMSaaS.
 */

/**
 * Os três endereços por onde o Keycloak (e cada produto) precisa responder — pedido explícito do
 * dono, 30/08/2026: "ele deve atender pelo IP da rede e pelo IP do tailscale, além de ir pelo
 * nome do tailscale também. isso não pode ser um limitador".
 *
 * Isso é o motivo de o realm não ter um "hostname canônico": o container roda com
 * `hostname-strict=false` e monta o `iss` a partir do endereço por onde a requisição chegou.
 * Como consequência, CADA client precisa aceitar redirect por todas as rotas — senão o login
 * funciona pela LAN e falha pelo Tailscale com "Invalid redirect_uri", que é exatamente o
 * limitador que o pedido proíbe.
 *
 * O certificado que o Keycloak serve (`apps/web/.certs/dev-cert.pem`) já traz os três no SAN
 * (`192.168.3.197`, `100.106.236.106`, `cmcrm-dev-01.tail7af88b.ts.net`) e vale até 2028-11-28 —
 * conferido antes de escrever isto, não presumido.
 */
type Rotas = { lan: string; tailscaleIp: string; tailscaleNome: string };

/**
 * Cada produto vive num host diferente, então cada um tem as SUAS três rotas. Os IPs e nomes
 * abaixo foram lidos dos próprios hosts (`ip -4 -o addr`, `tailscale ip -4`, `tailscale status`)
 * em 30/08/2026, não copiados de documentação.
 */
const ROTAS: Record<string, Rotas> = {
  // CMCRM: front servido pelo Vite em 5173 (HTTPS local, ver apps/web/.certs)
  cmcrm: {
    lan: "https://192.168.3.197:5173",
    tailscaleIp: "https://100.106.236.106:5173",
    tailscaleNome: "https://cmcrm-dev-01.tail7af88b.ts.net:5173",
  },
  // PreSales: Caddy escuta :443 e faz proxy para 127.0.0.1:3000. O nome na tailnet é
  // `comercial-01`, NÃO `home-comercial-01` (que é só o alias de SSH) — diferença real,
  // um redirect URI com o nome errado falha em silêncio.
  presales: {
    lan: "https://192.168.3.166",
    tailscaleIp: "https://100.65.166.64",
    tailscaleNome: "https://comercial-01.tail7af88b.ts.net",
  },
  // CMSaaS: Caddy escuta :443 e faz proxy para 127.0.0.1:3100.
  cmsaas: {
    lan: "https://192.168.3.182",
    tailscaleIp: "https://100.123.127.33",
    tailscaleNome: "https://saasmanager-01.tail7af88b.ts.net",
  },
};

function origens(r: Rotas): string[] {
  return [r.lan, r.tailscaleIp, r.tailscaleNome];
}

async function main() {
  const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
  const realm = process.env.SSO_REALM ?? "cloudmountain";
  const adminUsername = requireEnv("KEYCLOAK_ADMIN_USER");
  const adminPassword = requireEnv("KEYCLOAK_ADMIN_PASSWORD");

  const token = await getAdminToken({ baseUrl, adminUsername, adminPassword });
  const admin = new AdminClient(baseUrl, token);

  /**
   * O hardening abaixo NÃO foi escolhido agora: é o mesmo conjunto que `bootstrap-realm.ts` já
   * aplica ao realm `cmcrm`, lido de lá para que o realm novo não nasça mais fraco que o que ele
   * substitui. A única diferença deliberada é `displayName`, que o tema injeta no `<title>` e no
   * cabeçalho da tela de login: aqui ele nomeia a CASA, não um dos produtos, porque a mesma tela
   * autentica os três.
   */
  await admin.ensureRealm(realm, {
    organizationsEnabled: true,
    sslRequired: process.env.KEYCLOAK_SSL_REQUIRED ?? "external",
    passwordPolicy: "length(12) and notUsername and notEmail and passwordHistory(5)",
    bruteForceProtected: true,
    permanentLockout: false,
    failureFactor: 30,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: 900,
    minimumQuickLoginWaitSeconds: 60,
    quickLoginCheckMilliSeconds: 1000,
    revokeRefreshToken: true,
    refreshTokenMaxReuse: 0,
    registrationAllowed: false,
    resetPasswordAllowed: false,
    accessTokenLifespan: 300,
    displayName: "CloudMountain",
    loginTheme: "cloudmountain",
    defaultLocale: "pt-BR",
    supportedLocales: ["pt-BR"],
    internationalizationEnabled: true,
  });
  console.log(`realm ${realm} ok`);

  await admin.request("PUT", `/admin/realms/${realm}/events/config`, {
    adminEventsEnabled: true,
    adminEventsDetailsEnabled: true,
    eventsEnabled: true,
  });
  console.log("events habilitados");

  /**
   * O client-scope `organization` é o que faz o token carregar `org_id`. Ele existe no realm
   * porque a feature `organization` está ligada no container. Achado da Fase 0 que continua
   * valendo: mover o scope de optional para default responde 204 mas NÃO persiste neste
   * Keycloak — a garantia real vem do front pedindo `scope=organization` na authorization
   * request. O PUT fica como best-effort.
   */
  const scopes = await admin.request<Array<{ id: string; name: string }>>(
    "GET",
    `/admin/realms/${realm}/client-scopes`,
  );
  const organizationScope = scopes.json?.find((s) => s.name === "organization");
  if (!organizationScope)
    throw new Error(
      "client-scope 'organization' não encontrado — a feature `organization` está habilitada no container?",
    );

  for (const [produto, rotas] of Object.entries(ROTAS)) {
    const clientId = `${produto}-web`;
    const web = origens(rotas);

    /**
     * Client PÚBLICO com PKCE S256: são SPAs rodando em navegador, onde não existe lugar seguro
     * para guardar segredo de client. Mesmo desenho já validado em produção pelo `cmcrm-web`.
     *
     * `rootUrl`/`baseUrl` recebem a rota da LAN por serem o destino do "Voltar para o
     * <produto>" da tela de erro do Keycloak — um campo vazio ali deixa quem caiu num erro de
     * login sem caminho de volta a não ser digitar o endereço de novo (achado do doc 19).
     */
    const internalId = await admin.ensureClient(realm, {
      clientId,
      protocol: "openid-connect",
      publicClient: true,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      redirectUris: web.map((o) => `${o}/*`),
      webOrigins: web,
      rootUrl: rotas.lan,
      baseUrl: rotas.lan,
      attributes: { "pkce.code.challenge.method": "S256" },
    });
    console.log(`client ${clientId} ok — ${web.length} rotas`);

    await admin.request(
      "PUT",
      `/admin/realms/${realm}/clients/${internalId}/default-client-scopes/${organizationScope.id}`,
    );

    const mappers = await admin.request<Array<{ name: string }>>(
      "GET",
      `/admin/realms/${realm}/clients/${internalId}/protocol-mappers/models`,
    );

    /**
     * Sem este mapper o access token de um client público sai com `aud: ["account"]` e a
     * verificação de audience de cada API rejeitaria todo token real emitido para ele.
     */
    if (!mappers.json?.some((m) => m.name === `${clientId}-audience`)) {
      await admin.request(
        "POST",
        `/admin/realms/${realm}/clients/${internalId}/protocol-mappers/models`,
        {
          name: `${clientId}-audience`,
          protocol: "openid-connect",
          protocolMapper: "oidc-audience-mapper",
          config: {
            "included.client.audience": clientId,
            "id.token.claim": "false",
            "access.token.claim": "true",
          },
        },
      );
    }

    /**
     * `org_id` só faz sentido para produtos multi-tenant por Organization do Keycloak. Hoje é o
     * caso apenas do CMCRM: PreSales e CMSaaS resolvem o recorte pelo próprio banco. O mapper é
     * criado só onde é usado, em vez de espalhar um claim que ninguém lê.
     */
    if (produto === "cmcrm" && !mappers.json?.some((m) => m.name === "cmcrm-org-id")) {
      await admin.request(
        "POST",
        `/admin/realms/${realm}/clients/${internalId}/protocol-mappers/models`,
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
  }

  /**
   * Papel de realm que separa LER o Sistema de Atualização de AGIR nele (ADR 0013 §2.8). Vive no
   * Keycloak, e não na tabela `users`, porque `users` é por organização (RLS forçada) e um
   * direito que atravessa organizações não pode morar lá sem virar mentira de escopo.
   *
   * Criar o papel não concede a ninguém — conceder continua sendo ato de operação, por
   * `scripts/papel-de-operador.ts`.
   */
  await admin.ensureRealmRole(
    realm,
    "cmcrm-platform-operator",
    "Aciona o Sistema de Atualização do CMCRM (atualizar agora, planejar, cancelar). Ler é de org_admin; agir exige este papel de realm, que não pertence a organização nenhuma. Ver ADR 0013 §2.8.",
  );
  console.log('papel de realm "cmcrm-platform-operator" ok');

  console.log(`\nbootstrap do realm ${realm} concluído.`);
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
