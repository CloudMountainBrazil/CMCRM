export interface Microsoft365Config {
  tenantId: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthRedirectUri: string;
  notificationClientState: string;
  notificationPort: number;
  notificationPublicUrl?: string;
  sharedMailboxUpn?: string;
  testAccountEmail?: string;
}

const ALL_ENV_KEYS = [
  "MS_TENANT_ID",
  "MS_OAUTH_CLIENT_ID",
  "MS_OAUTH_CLIENT_SECRET",
  "MS_OAUTH_REDIRECT_URI",
] as const;

/**
 * Mesmo padrão fail-fast do Spike 7 (`spike-07-whatsapp/src/config.ts`) e do Spike 8
 * (`spike-08-google-workspace/src/config.ts`): nunca simula uma variável ausente com um valor
 * mockado — para com erro claro. Cada script pede só o subconjunto de variáveis que realmente
 * precisa (`require`), para que uma prova puramente lógica (ex.: `prove:throttling-retry-after`)
 * não seja bloqueada por variáveis que não usa.
 */
export function loadMicrosoft365Config(options: { require?: readonly string[] } = {}): Microsoft365Config {
  const required = options.require ?? ALL_ENV_KEYS;
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Spike 9 bloqueado: variável(is) de ambiente ausente(s) (${missing.join(", ")}). Nenhuma credencial Microsoft 365/Entra ID foi provisionada ainda — ver README.md "Como desbloquear". Este script não usa mock: falha em vez de simular a chamada real ao Microsoft Graph.`,
    );
  }
  return {
    tenantId: process.env.MS_TENANT_ID ?? "",
    oauthClientId: process.env.MS_OAUTH_CLIENT_ID ?? "",
    oauthClientSecret: process.env.MS_OAUTH_CLIENT_SECRET ?? "",
    oauthRedirectUri: process.env.MS_OAUTH_REDIRECT_URI ?? "http://localhost:8888/oauth/callback",
    notificationClientState: process.env.MS_GRAPH_CLIENT_STATE ?? "",
    notificationPort: Number(process.env.MS_GRAPH_NOTIFICATION_PORT ?? "8889"),
    notificationPublicUrl: process.env.MS_GRAPH_NOTIFICATION_PUBLIC_URL,
    sharedMailboxUpn: process.env.MS_SHARED_MAILBOX_UPN,
    testAccountEmail: process.env.MS_TEST_ACCOUNT_EMAIL,
  };
}
