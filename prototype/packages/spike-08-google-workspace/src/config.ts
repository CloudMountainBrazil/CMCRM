export interface GoogleWorkspaceConfig {
  oauthClientId: string;
  oauthClientSecret: string;
  oauthRedirectUri: string;
  pubsubTopic: string;
  pubsubPushAudience: string;
  pubsubPushPort: number;
  pubsubPushPublicUrl?: string;
  calendarChannelToken: string;
  calendarWebhookPort: number;
  calendarWebhookPublicUrl?: string;
  testAccountEmail?: string;
}

const ALL_ENV_KEYS = [
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GOOGLE_OAUTH_REDIRECT_URI",
] as const;

/**
 * Carrega a configuração real do projeto Google Cloud/OAuth Client. Deliberadamente falha-rápido
 * em vez de simular: se uma variável exigida não existir, o script para com um erro claro — nunca
 * segue em frente com um valor mockado. Mesmo padrão do Spike 7 (src/config.ts,
 * prototype/packages/spike-07-whatsapp): cada script pede só o subconjunto de variáveis que
 * realmente precisa (`require`), para que uma prova puramente lógica (ex.: `prove:dedup`) não
 * seja bloqueada por variáveis que não usa.
 */
export function loadGoogleWorkspaceConfig(options: { require?: readonly string[] } = {}): GoogleWorkspaceConfig {
  const required = options.require ?? ALL_ENV_KEYS;
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Spike 8 bloqueado: variável(is) de ambiente ausente(s) (${missing.join(", ")}). Nenhuma credencial de Google Workspace foi provisionada ainda — ver README.md "Como desbloquear". Este script não usa mock: falha em vez de simular a chamada real à API do Google.`,
    );
  }
  return {
    oauthClientId: process.env.GOOGLE_OAUTH_CLIENT_ID ?? "",
    oauthClientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    oauthRedirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI ?? "http://localhost:8788/oauth/callback",
    pubsubTopic: process.env.GOOGLE_PUBSUB_TOPIC ?? "",
    pubsubPushAudience: process.env.GOOGLE_PUBSUB_PUSH_AUDIENCE ?? "",
    pubsubPushPort: Number(process.env.GOOGLE_PUBSUB_PUSH_PORT ?? "8789"),
    pubsubPushPublicUrl: process.env.GOOGLE_PUBSUB_PUSH_PUBLIC_URL,
    calendarChannelToken: process.env.GOOGLE_CALENDAR_CHANNEL_TOKEN ?? "",
    calendarWebhookPort: Number(process.env.GOOGLE_CALENDAR_WEBHOOK_PORT ?? "8790"),
    calendarWebhookPublicUrl: process.env.GOOGLE_CALENDAR_WEBHOOK_PUBLIC_URL,
    testAccountEmail: process.env.GOOGLE_TEST_ACCOUNT_EMAIL,
  };
}
